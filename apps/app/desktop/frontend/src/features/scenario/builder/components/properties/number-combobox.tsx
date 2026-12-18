import { Label } from '@/components/ui/label';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '@/components/ui/combobox';

interface NumberComboboxProps {
  id: string;
  label: string;
  value: string | null;
  suggestions: readonly string[];
  onChange: (value: string) => void;
  inputValue?: string;
  onInputChange?: (value: string) => void;
  placeholder?: string;
  description?: string;
  emptyMessage?: string;
  inputClassName?: string;
  ariaLabel?: string;
  showTrigger?: boolean;
}

export function NumberCombobox({
  id,
  label,
  value,
  suggestions,
  onChange,
  inputValue,
  onInputChange,
  placeholder,
  description,
  emptyMessage,
  inputClassName,
  ariaLabel,
  showTrigger = true,
}: NumberComboboxProps) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Combobox
        items={suggestions}
        value={value}
        inputValue={inputValue}
        onValueChange={(nextValue) => onChange(nextValue ?? '')}
        onInputValueChange={onInputChange}
        openOnInputClick
      >
        <ComboboxInput
          id={id}
          aria-label={ariaLabel ?? label}
          placeholder={placeholder}
          className={inputClassName ?? 'w-full'}
          showTrigger={showTrigger}
        />
        <ComboboxContent>
          <ComboboxEmpty>{emptyMessage ?? 'No numbers found.'}</ComboboxEmpty>
          <ComboboxList>
            {(item: string) => (
              <ComboboxItem key={item} value={item}>
                {item}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
    </div>
  );
}
