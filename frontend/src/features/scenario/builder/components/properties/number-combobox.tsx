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
  value: string;
  suggestions: string[];
  onChange: (value: string) => void;
  placeholder?: string;
  description?: string;
}

export function NumberCombobox({
  id,
  label,
  value,
  suggestions,
  onChange,
  placeholder,
  description,
}: NumberComboboxProps) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Combobox
        items={suggestions}
        value={value}
        onValueChange={(nextValue) => onChange(nextValue ?? '')}
        openOnInputClick
      >
        <ComboboxInput
          id={id}
          placeholder={placeholder}
        />
        <ComboboxContent>
          <ComboboxEmpty>No numbers found.</ComboboxEmpty>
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
