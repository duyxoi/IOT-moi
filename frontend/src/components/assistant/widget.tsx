"use client";

import { useState } from "react";
import { ChatView } from "../views/chat";
import styles from "./widget.module.css";

/** Nút trợ lý nổi để ra lệnh từ bất kỳ trang nào mà không rời màn hình đang xem. */
export function AssistantWidget() {
  const [open, setOpen] = useState(false);
  return (
    <>
      {open && (
        <section className={styles.panel} aria-label="Trợ lý cây trồng nhanh">
          <header className={styles.header}>
            <strong>Trợ lý cây trồng</strong>
            <button
              type="button"
              className={styles.close}
              aria-label="Thu nhỏ trợ lý"
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </header>
          <div className={styles.body}>
            <ChatView compact />
          </div>
        </section>
      )}
      <button
        type="button"
        className={styles.launcher}
        aria-expanded={open}
        aria-label={open ? "Thu nhỏ trợ lý" : "Mở trợ lý cây trồng"}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? "×" : "💬 Trợ lý"}
      </button>
    </>
  );
}
