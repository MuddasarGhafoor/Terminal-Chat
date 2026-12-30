// One of several choices.

import { Check } from "lucide-react";
import { Dropdown } from "./Dropdown";

interface SelectProps<T extends string | number> {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  disabled?: boolean;
  onChange: (value: T) => void;
}

export function Select<T extends string | number>({ label, value, options, disabled, onChange }: SelectProps<T>) {
  const text = options.find(([option]) => option === value)?.[1] ?? "…";
  return (
    <Dropdown label={label} text={text} disabled={disabled}>
      {(close) =>
        options.map(([option, name]) => (
          <button
            key={option}
            type="button"
            role="option"
            data-choice
            aria-selected={option === value}
            className="menu__item dropdown__item"
            onClick={() => {
              close();
              if (option !== value) onChange(option);
            }}
          >
            {name}
            {option === value && <Check size={15} aria-hidden />}
          </button>
        ))
      }
    </Dropdown>
  );
}
