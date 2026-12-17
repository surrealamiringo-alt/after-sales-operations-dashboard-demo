import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

interface MultiSelectFilterProps {
  label: string;
  options: string[];
  value: string[];
  onChange: (value: string[]) => void;
  formatOption?: (value: string) => string;
}

function MultiSelectFilter({
  label,
  options,
  value,
  onChange,
  formatOption = (option: string) => option,
}: MultiSelectFilterProps) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [keyword, setKeyword] = useState<string>('');
  const visibleOptions = useMemo<string[]>(
    () =>
      options.filter((option: string) =>
        formatOption(option).toLowerCase().includes(keyword.toLowerCase()),
      ),
    [formatOption, keyword, options],
  );
  const allSelected = options.length > 0 && value.length === options.length;
  const summary = allSelected
    ? `全部 ${options.length} 项`
    : value.length === 1
      ? formatOption(value[0])
      : `已选 ${value.length} 项`;

  const toggleOption = (option: string): void => {
    if (value.includes(option)) {
      if (value.length === 1) return;
      onChange(value.filter((item: string) => item !== option));
      return;
    }
    onChange([...value, option]);
  };

  useEffect(() => {
    const closeWhenClickingOutside = (event: PointerEvent): void => {
      const details = detailsRef.current;
      if (!details?.open || details.contains(event.target as Node)) return;
      details.removeAttribute('open');
    };

    document.addEventListener('pointerdown', closeWhenClickingOutside, true);
    return () => {
      document.removeEventListener('pointerdown', closeWhenClickingOutside, true);
    };
  }, []);

  return (
    <label className="return-filter-field">
      <span>{label}</span>
      <details ref={detailsRef} className="return-multi-select">
        <summary>
          <strong>{summary}</strong>
          <ChevronDown size={15} />
        </summary>
        <div className="return-multi-menu">
          <div className="return-multi-search">
            <Search size={14} />
            <input
              value={keyword}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                setKeyword(event.target.value)
              }
              placeholder={`搜索${label}`}
            />
            {keyword ? (
              <button type="button" onClick={() => setKeyword('')}>
                <X size={13} />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="return-select-all"
            onClick={() => onChange(allSelected ? [options[0]] : [...options])}
          >
            {allSelected ? '仅保留第一项' : '选择全部'}
          </button>
          <div className="return-multi-options">
            {visibleOptions.map((option: string) => {
              const checked = value.includes(option);
              return (
                <button
                  type="button"
                  key={option}
                  className={checked ? 'selected' : ''}
                  onClick={() => toggleOption(option)}
                >
                  <i>{checked ? <Check size={12} /> : null}</i>
                  <span>{formatOption(option)}</span>
                </button>
              );
            })}
          </div>
        </div>
      </details>
    </label>
  );
}

export { MultiSelectFilter };
