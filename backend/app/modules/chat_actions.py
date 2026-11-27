"""Đề xuất thao tác của trợ lý.

Backend chỉ soạn đề xuất có cấu trúc. Giao diện gọi đúng API điều khiển sẵn có sau khi người
dùng xác nhận, nên mọi lệnh vẫn đi qua cùng các kiểm tra an toàn của bơm và lịch tưới.
LLM chỉ chọn ý định và tham số; nó không bao giờ tự gửi lệnh.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Literal
from uuid import uuid4

from pydantic import BaseModel, ValidationError

from app.core.schemas import PolicyRequest
from app.integrations.chat_llm import Plan

if TYPE_CHECKING:
    from app.modules.chat import Snapshot

ActionKind = Literal["pump", "schedule", "weather_mode", "capture"]
PROPOSAL_TTL = timedelta(minutes=2)
CONFIRM_HINT = "Bấm Xác nhận hoặc nói “xác nhận” để thực hiện, nói “hủy” để bỏ qua."
LIMITS = (
    "ngưỡng đất 10–60%, mỗi lần tưới 1–15 giây, nghỉ 30–3600 giây, "
    "chu kỳ 1–1440 phút, giờ dạng HH:MM"
)


class Proposal(BaseModel):
    kind: ActionKind
    summary: str
    confirm: bool
    request: dict
    expires_at: datetime


def _proposal(kind: ActionKind, summary: str, request: dict, at: datetime, *, confirm: bool):
    return Proposal(
        kind=kind,
        summary=summary,
        confirm=confirm,
        request=request,
        expires_at=at + PROPOSAL_TTL,
    ).model_dump(mode="json")


def _clock(value: str) -> str:
    """Chuẩn hóa "6:00", "6h", "17h30" về HH:MM; giá trị lạ để PolicyRequest từ chối."""
    match = re.fullmatch(r"\s*(\d{1,2})\s*(?:[:hH.]\s*(\d{1,2})?)?\s*", value)
    if not match:
        return value
    return f"{int(match[1]):02d}:{int(match[2] or 0):02d}"


def describe_schedule(policy: PolicyRequest) -> str:
    if not policy.enabled:
        return "Tắt tưới tự động, chuyển sang tưới thủ công."
    if policy.schedule_kind == "interval":
        when = f"kiểm tra mỗi {policy.interval_minutes} phút"
    else:
        when = f"kiểm tra lúc {', '.join(policy.daily_times)} hằng ngày"
    return (
        f"Tưới tự động: {when}; tưới {policy.duration_seconds} giây khi độ ẩm đất dưới "
        f"{policy.threshold:g}%; nghỉ tối thiểu {policy.cooldown_seconds} giây giữa hai lần."
    )


def _pump(plan: Plan, snapshot: Snapshot, at: datetime):
    if plan.pump_action is None:
        return "insufficient_data", "Bạn muốn bật hay tắt bơm? Ví dụ: “Tưới 5 giây”.", None
    if plan.pump_action == "off":
        request = {"command_id": str(uuid4()), "action": "pump_off", "duration_seconds": 1}
        return (
            "action",
            "Đang gửi lệnh tắt bơm.",
            _proposal("pump", "Tắt bơm", request, at, confirm=False),
        )
    seconds = plan.pump_seconds
    if seconds is None:
        seconds = snapshot.schedule.duration_seconds if snapshot.schedule else 5
    if not 1 <= seconds <= 15:
        return (
            "insufficient_data",
            "Thời lượng yêu cầu nằm ngoài giới hạn 1–15 giây. Hãy nói lại, ví dụ “Tưới 5 giây”.",
            None,
        )
    notes = []
    if snapshot.device is None or not snapshot.device.online:
        notes.append("Lưu ý: thiết bị đang ngoại tuyến nên lệnh có thể bị từ chối.")
    elif snapshot.device.pump == "on":
        notes.append("Lưu ý: bơm đang chạy, cần chờ lần tưới trước hoàn tất.")
    if snapshot.sensor and snapshot.sensor.values.soil_moisture_pct is not None:
        notes.append(f"Độ ẩm đất hiện tại {snapshot.sensor.values.soil_moisture_pct:g}%.")
    request = {"command_id": str(uuid4()), "action": "pump_on", "duration_seconds": seconds}
    answer = " ".join([f"Mình sẽ bật bơm {seconds} giây.", *notes, CONFIRM_HINT])
    return (
        "action",
        answer,
        _proposal("pump", f"Bật bơm {seconds} giây", request, at, confirm=True),
    )


def _schedule(plan: Plan, snapshot: Snapshot, at: datetime):
    current = snapshot.schedule
    if current is None:
        return "insufficient_data", "Chưa đọc được cấu hình lịch tưới hiện tại.", None
    changes: dict = {}
    if plan.schedule_times:
        changes.update(
            schedule_kind="daily", daily_times=[_clock(value) for value in plan.schedule_times]
        )
    if plan.schedule_interval_minutes is not None:
        changes.update(schedule_kind="interval", interval_minutes=plan.schedule_interval_minutes)
    if plan.schedule_kind is not None:
        changes["schedule_kind"] = plan.schedule_kind
    if plan.schedule_threshold is not None:
        changes["threshold"] = plan.schedule_threshold
    if plan.schedule_duration_seconds is not None:
        changes["duration_seconds"] = plan.schedule_duration_seconds
    if plan.schedule_cooldown_seconds is not None:
        changes["cooldown_seconds"] = plan.schedule_cooldown_seconds
    if plan.schedule_enabled is not None:
        changes["enabled"] = plan.schedule_enabled
    elif changes.keys() & {"schedule_kind", "daily_times", "interval_minutes"}:
        changes["enabled"] = True  # Hẹn giờ hoặc đặt chu kỳ nghĩa là muốn lịch chạy.
    if not changes:
        return (
            "insufficient_data",
            "Bạn muốn đổi gì trong lịch tưới? Ví dụ: “Tưới tự động mỗi 30 phút, ngưỡng 30%”.",
            None,
        )
    try:
        policy = PolicyRequest.model_validate({**current.model_dump(), **changes})
    except ValidationError:
        return "insufficient_data", f"Giá trị lịch chưa hợp lệ. Giới hạn: {LIMITS}.", None
    changes = {key: getattr(policy, key) for key in changes}
    summary = describe_schedule(policy)
    notes = []
    if policy.enabled:
        notes.append("Lịch chỉ tưới khi đất khô, không có dự báo mưa và đủ điều kiện an toàn.")
        if policy.schedule_kind == "interval":
            notes.append(f"Lần kiểm tra đầu tiên sau {policy.interval_minutes} phút.")
    answer = " ".join([f"Mình sẽ cập nhật lịch. {summary}", *notes, CONFIRM_HINT])
    return (
        "action",
        answer,
        _proposal("schedule", summary, {"changes": changes}, at, confirm=True),
    )


def _weather_mode(plan: Plan, snapshot: Snapshot, at: datetime):
    mode = plan.weather_mode or ("demo" if plan.demo_rain is not None else None)
    if mode is None:
        return (
            "insufficient_data",
            "Bạn muốn giả lập có mưa, không mưa hay dùng dự báo LIVE?",
            None,
        )
    rain = plan.demo_rain
    if rain is None:
        rain = bool(snapshot.weather and snapshot.weather.demo_rain)
    if mode == "live":
        summary = "Dùng dự báo mưa LIVE từ mô hình XGBoost cho tưới tự động"
    elif rain:
        summary = "Giả lập DEMO có mưa: lịch tự động sẽ chặn tưới"
    else:
        summary = "Giả lập DEMO không mưa: lịch được tưới khi đất khô"
    return (
        "action",
        f"Đang chuyển chế độ thời tiết. {summary}.",
        _proposal("weather_mode", summary, {"mode": mode, "demo_rain": rain}, at, confirm=False),
    )


def _capture(plan: Plan, snapshot: Snapshot, at: datetime):
    return (
        "action",
        (
            "Đang yêu cầu camera chụp ảnh để AI phân tích lá và quả. Kết quả có ở trang "
            "Phân tích AI sau ít giây; bạn có thể hỏi “Ảnh lá mới nhất thế nào?”."
        ),
        _proposal("capture", "Chụp ảnh lá và quả", {"purpose": "both"}, at, confirm=False),
    )


BUILDERS = {
    "pump": _pump,
    "schedule": _schedule,
    "weather_mode": _weather_mode,
    "capture": _capture,
}
READ_ONLY_PAGES = {
    "schedule": "Lịch tưới",
    "weather_mode": "Lịch tưới",
    "capture": "Phân tích AI",
}


def propose(intent: ActionKind, plan: Plan, snapshot: Snapshot, at: datetime):
    """Trả (status, answer, proposal | None) cho một ý định thao tác."""
    return BUILDERS[intent](plan, snapshot, at)


def read_only_answer(intent: ActionKind) -> str:
    return (
        "Trợ lý hiện chỉ đọc dữ liệu và tư vấn. "
        f"Cần dùng mục {READ_ONLY_PAGES[intent]} để thực hiện thao tác này."
    )
