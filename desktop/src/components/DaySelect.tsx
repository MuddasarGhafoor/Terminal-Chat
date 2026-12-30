// A day, chosen in a small calendar; none is a choice too.

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addMonths, dayLabel, dayOf, monthDays, monthLabel, monthOf, parseDay, WEEKDAYS } from "@shared/calendar";
import { Dropdown } from "./Dropdown";

interface DaySelectProps {
  label: string;
  /** "2026-12-31", or empty. */
  value: string;
  /** The first and the last day that can be chosen; empty for no limit. */
  min?: string;
  max?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

export function DaySelect(props: DaySelectProps) {
  return (
    <Dropdown label={props.label} text={props.value ? dayLabel(props.value) : props.label} disabled={props.disabled} columns={7}>
      {(close) => (
        <Calendar
          {...props}
          onChange={(day) => {
            close();
            props.onChange(day);
          }}
        />
      )}
    </Dropdown>
  );
}

function Calendar({ value, min, max, onChange }: DaySelectProps) {
  const [month, setMonth] = useState(() => monthOf(parseDay(value) ?? parseDay(max ?? "") ?? new Date()));
  const today = dayOf(new Date());
  const turn = (by: number, label: string, Icon: typeof ChevronLeft) => (
    <button type="button" className="topbar__icon-btn" onClick={() => setMonth(addMonths(month, by))} aria-label={label}>
      <Icon size={17} />
    </button>
  );
  return (
    <div className="calendar">
      <div className="calendar__head">
        {turn(-1, "The month before", ChevronLeft)}
        <span aria-live="polite">{monthLabel(month)}</span>
        {turn(1, "The next month", ChevronRight)}
      </div>
      <div className="calendar__days">
        {WEEKDAYS.map((name) => (
          <span key={name} className="calendar__weekday">
            {name}
          </span>
        ))}
        {monthDays(month).map((day, i) =>
          day ? (
            <button
              key={day}
              type="button"
              data-choice
              aria-selected={day === value}
              aria-label={dayLabel(day)}
              className={`calendar__day ${day === today ? "is-today" : ""}`}
              disabled={Boolean((min && day < min) || (max && day > max))}
              onClick={() => onChange(day)}
            >
              {Number(day.slice(-2))}
            </button>
          ) : (
            <span key={i} />
          )
        )}
      </div>
      <button type="button" className="menu__item calendar__none" onClick={() => onChange("")} disabled={!value}>
        No limit
      </button>
    </div>
  );
}
