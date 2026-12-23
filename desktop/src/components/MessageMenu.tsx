// The menu of one message, opened by right-click or the arrow next to it.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Copy, CornerUpRight, Pencil, Reply, Trash2 } from "lucide-react";
import type { Message } from "../types";

export interface MenuPosition {
  x: number;
  y: number;
}

interface MessageMenuProps {
  message: Message;
  at: MenuPosition;
  onClose: () => void;
  /** Only while searching: leave the search and show the message in place. */
  onShowInChat: (() => void) | null;
  onReply: () => void;
  onCopy: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

const MARGIN = 8;

export function MessageMenu(props: MessageMenuProps) {
  const { message, at, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(at);

  // Keep the menu inside the window, and let the keyboard reach it.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPosition({
      x: Math.max(MARGIN, Math.min(at.x, window.innerWidth - el.offsetWidth - MARGIN)),
      y: Math.max(MARGIN, Math.min(at.y, window.innerHeight - el.offsetHeight - MARGIN)),
    });
    el.querySelector("button")?.focus();
  }, [at]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const buttons = Array.from(ref.current?.querySelectorAll("button") ?? []);
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(index + step + buttons.length) % buttons.length]?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("wheel", onClose, { passive: true });
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("wheel", onClose);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  const item = (label: string, icon: React.ReactNode, action: () => void) => (
    <button
      type="button"
      role="menuitem"
      className="menu__item"
      onClick={() => {
        onClose();
        action();
      }}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className="menu" role="menu" ref={ref} style={{ left: position.x, top: position.y }}>
      {props.onShowInChat && item("Show in chat", <CornerUpRight size={16} />, props.onShowInChat)}
      {!message.deleted && item("Reply", <Reply size={16} />, props.onReply)}
      {!message.deleted && item("Copy", <Copy size={16} />, props.onCopy)}
      {!message.deleted &&
        message.direction === "out" &&
        item("Edit", <Pencil size={16} />, props.onEdit)}
      {item("Delete", <Trash2 size={16} />, props.onDelete)}
    </div>
  );
}
