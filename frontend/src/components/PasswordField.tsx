import { useId, useState } from "react";
import { evaluatePassword, passwordAdvice } from "../lib/passwordStrength";

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  required?: boolean;
  minLength?: number;
  /** Say how strong it is while it is typed (sign-up and reset). */
  showStrength?: boolean;
  disabled?: boolean;
  name?: string;
};

export function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  required = false,
  minLength = 8,
  showStrength = false,
  disabled = false,
  name,
}: Props) {
  const [visible, setVisible] = useState(false);
  const inputId = useId();
  const strengthId = useId();
  const strength = showStrength && value ? evaluatePassword(value) : null;

  return (
    <div className="password">
      <label htmlFor={inputId}>{label}</label>
      <div className="password-box">
        <input
          id={inputId}
          name={name}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          required={required}
          minLength={minLength}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          aria-describedby={strength ? strengthId : undefined}
        />
        <button
          type="button"
          className="password-show"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          aria-controls={inputId}
        >
          {visible ? "Hide" : "Show"}
        </button>
      </div>
      {strength && (
        <div id={strengthId} className="strength" aria-live="polite">
          <span className="strength-bar" data-score={strength.score} aria-hidden="true">
            <span style={{ width: `${(strength.score / 4) * 100}%` }} />
          </span>
          <p>
            {strength.label}. {passwordAdvice(strength)}
          </p>
        </div>
      )}
    </div>
  );
}
