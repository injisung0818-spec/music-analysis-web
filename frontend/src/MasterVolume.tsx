export type MasterVolumeProps = {
  value: number;
  onChange: (value: number) => void;
};

export function MasterVolume({value, onChange}: MasterVolumeProps) {
  return <label className="masterVolume">
    <span>전체 볼륨</span>
    <input type="range" min="0" max="100" value={Math.round(value * 100)}
      onChange={event => onChange(event.currentTarget.valueAsNumber / 100)}/>
    <span className="masterVolumeValue" aria-hidden="true">{Math.round(value * 100)}%</span>
  </label>;
}
