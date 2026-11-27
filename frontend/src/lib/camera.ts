// Cấu hình ESP32-CAM dùng chung giữa trang Phân tích AI và Trợ lý cây trồng.
export const CAM_IP_STORAGE_KEY = "plantcare_esp32_cam_ip";
export const DEFAULT_CAM_IP = "10.206.13.82";

export function savedCamIp() {
  if (typeof window === "undefined") return DEFAULT_CAM_IP;
  const value =
    window.localStorage.getItem(CAM_IP_STORAGE_KEY) || DEFAULT_CAM_IP;
  return value
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
}
