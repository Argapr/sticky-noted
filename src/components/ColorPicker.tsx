import { NOTE_COLORS } from "../types";

interface Props {
  value: string;
  onChange: (color: string) => void;
}

function ColorPicker({ value, onChange }: Props) {
  return (
    <div className="swatches">
      {NOTE_COLORS.map((color) => (
        <button
          key={color.value}
          type="button"
          className={
            color.value === value ? "swatch swatch--active" : "swatch"
          }
          style={{ background: color.value }}
          title={color.name}
          aria-label={`Warna ${color.name}`}
          onClick={() => onChange(color.value)}
        />
      ))}
    </div>
  );
}

export default ColorPicker;
