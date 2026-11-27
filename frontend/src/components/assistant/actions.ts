import { type Command, type Policy, request, statusLabel } from "@/lib/api";
import { savedCamIp } from "@/lib/camera";

export type Proposal = {
  kind: "pump" | "schedule" | "weather_mode" | "capture";
  summary: string;
  confirm: boolean;
  request: Record<string, unknown>;
  expires_at: string;
};

export type ActionState =
  | { status: "pending" }
  | { status: "running" }
  | { status: "done"; text: string; commandId?: string }
  | { status: "failed"; text: string }
  | { status: "cancelled" };

const POLICY_FIELDS = [
  "enabled",
  "threshold",
  "duration_seconds",
  "cooldown_seconds",
  "schedule_kind",
  "daily_times",
  "interval_minutes",
] as const;

export const CONFIRM_WORDS =
  /^(xác nhận|xac nhan|đồng ý|dong y|ok|oke|okay|làm đi|lam di|thực hiện|thuc hien)[.! ]*$/i;
export const CANCEL_WORDS =
  /^(hủy|huỷ|huy|thôi|thoi|không|khong|bỏ qua|bo qua)[.! ]*$/i;

export function expired(proposal: Proposal) {
  return Date.parse(proposal.expires_at) < Date.now();
}

export function describeCommand(command: Command | undefined) {
  if (!command) return "";
  const label = statusLabel[command.status] ?? command.status;
  return command.reason ? `${label}: ${command.reason}` : label;
}

/**
 * Gọi đúng API điều khiển mà các trang Điều khiển, Lịch tưới và Phân tích AI đang dùng.
 * Backend vẫn kiểm tra an toàn như khi bấm nút trên các trang đó.
 */
export async function executeProposal(
  proposal: Proposal,
  token: string,
  policy: Policy,
): Promise<{ text: string; commandId?: string }> {
  if (expired(proposal))
    throw new Error("Đề xuất đã hết hạn (2 phút). Hãy nói lại yêu cầu.");
  const body = proposal.request;
  switch (proposal.kind) {
    case "pump": {
      const command = await request<Command>("/irrigation/commands", token, {
        method: "POST",
        body: JSON.stringify(body),
      });
      const on = command.action === "pump_on";
      return {
        text: on
          ? `Đã gửi lệnh bật bơm ${command.duration_ms / 1000} giây; đang chờ thiết bị phản hồi.`
          : "Đã gửi lệnh tắt bơm; đang chờ thiết bị phản hồi.",
        commandId: command.id,
      };
    }
    case "schedule": {
      const current = Object.fromEntries(
        POLICY_FIELDS.map((key) => [key, policy[key]]),
      );
      const changes = (body.changes ?? {}) as Record<string, unknown>;
      await request<Policy>("/irrigation/policy", token, {
        method: "PUT",
        body: JSON.stringify({ ...current, ...changes }),
      });
      return { text: `Đã cập nhật lịch tưới. ${proposal.summary}` };
    }
    case "weather_mode": {
      const weather = await request<{ reason: string }>(
        "/weather/mode",
        token,
        {
          method: "PUT",
          body: JSON.stringify(body),
        },
      );
      return { text: `Đã chuyển chế độ thời tiết. ${weather.reason}.` };
    }
    case "capture": {
      try {
        await request(
          `/stream/capture-esp32?cam_ip=${encodeURIComponent(savedCamIp())}`,
          token,
          { method: "POST", signal: AbortSignal.timeout(20000) },
        );
        return {
          text: "ESP32-CAM đã chụp và gửi ảnh; AI đang phân tích lá và quả. Xem kết quả ở trang Phân tích AI.",
        };
      } catch (direct) {
        try {
          await request("/stream/capture?purpose=both", token, {
            method: "POST",
          });
          return {
            text: "Đã lấy khung hình từ livestream và đưa vào hàng đợi phân tích lá và quả.",
          };
        } catch {
          throw direct;
        }
      }
    }
  }
}
