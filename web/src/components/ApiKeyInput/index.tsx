import { useState, type Ref } from 'react';

export interface ApiKeyInputProps {
  readonly id?: string | undefined;
  readonly ref?: Ref<HTMLInputElement> | undefined;
  readonly ariaLabel?: string | undefined;
  readonly ariaInvalid?: boolean | undefined;
  readonly describedBy?: string | undefined;
  readonly placeholder?: string | undefined;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
  readonly boxClassName: string | undefined;
  readonly inputClassName: string | undefined;
  readonly toggleClassName: string | undefined;
}

/**
 * Masked credential input with Show/Hide toggle and password-manager opt-outs.
 * Shared by ByokDialog and TextModels provider forms so credential attributes
 * (`new-password`, 1Password/LastPass opt-outs, toggle ARIA labels) stay in one place.
 */
export function ApiKeyInput({
  id,
  ref,
  ariaLabel,
  ariaInvalid,
  describedBy,
  placeholder,
  value,
  disabled,
  onChange,
  boxClassName,
  inputClassName,
  toggleClassName,
}: ApiKeyInputProps) {
  const [show, setShow] = useState(false);
  return (
    <div className={boxClassName}>
      <input
        ref={ref}
        id={id}
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid ? true : undefined}
        aria-describedby={describedBy}
        className={inputClassName}
        type={show ? 'text' : 'password'}
        inputMode="text"
        // `new-password` is honored more reliably than `off` for
        // credential-shaped fields; the data-* opt-outs stop 1Password and
        // LastPass from capturing the key.
        autoComplete="new-password"
        data-1p-ignore
        data-lpignore="true"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(event) => { onChange(event.target.value); }}
      />
      <button
        type="button"
        className={toggleClassName}
        aria-label={show ? 'Hide API key' : 'Show API key'}
        disabled={disabled}
        onClick={() => { setShow((current) => !current); }}
      >
        {show ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}
