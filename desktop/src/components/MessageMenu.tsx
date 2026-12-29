// The menu of one message, opened by right-click or the arrow next to it.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Copy, Download, Eye, Pencil, Pin, PinOff, Reply, Star, StarOff, Trash2 } from "lucide-react";
import { parseMessageContent } from "@shared/messageText";
import type { Message } from "../types";
import type { FileAction } from "./FileMessage";
import { ReactionRow } from "./ReactionRow";

export interface MenuPosition {
  x: number;
  y: number;
}

interface MessageMenuProps {
  message: Message;
  at: MenuPosition;
  /** Show only the reactions. */
  reactionsOnly: boolean;
  onClose: () => void;
  onReact: (emoji: string) => void;
  /** Pick from all emoji. */
  onMoreReactions: () => void;
  onReply: () => void;
  onCopy: () => void;
  onEdit: () => void;
  onPin: () => void;
  onStar: () => void;
  onDelete: () => void;
  /** For a message with a file. */
  onFile: (action: FileAction) => void;
}

const MARGIN = 8;

export function MessageMenu(props: MessageMenuProps) {
  const { message, at, onClose } = props;
  const { file } = parseMessageContent(message.content);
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
      const step = /^Arrow(Down|Right)$/.test(e.key) ? 1 : /^Arrow(Up|Left)$/.test(e.key) ? -1 : 0;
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

  const then = (action: () => void) => () => {
    onClose();
    action();
  };

  return (
    <div className="menu" role="menu" ref={ref} style={{ left: position.x, top: position.y }}>
      {!message.deleted && (
        <ReactionRow
          message={message}
          onReact={(emoji) => then(() => props.onReact(emoji))()}
          onMore={then(props.onMoreReactions)}
        />
      )}
      {!props.reactionsOnly && (
        <>
          {!message.deleted && (
            <>
              {item("Reply", <Reply size={16} />, props.onReply)}
              {file && item("Show", <Eye size={16} />, () => props.onFile("show"))}
              {file && message.fileHere && item("Save as", <Download size={16} />, () => props.onFile("save"))}
              {!file && item("Copy", <Copy size={16} />, props.onCopy)}
              {!file && message.direction === "out" && item("Edit", <Pencil size={16} />, props.onEdit)}
              {message.pinned
                ? item("Unpin", <PinOff size={16} />, props.onPin)
                : item("Pin for both", <Pin size={16} />, props.onPin)}
              {message.starred
                ? item("Remove star", <StarOff size={16} />, props.onStar)
                : item("Star", <Star size={16} />, props.onStar)}
            </>
          )}
          {item("Delete", <Trash2 size={16} />, props.onDelete)}
        </>
      )}
    </div>
  );
}
