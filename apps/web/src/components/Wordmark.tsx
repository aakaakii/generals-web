import type { CSSProperties } from 'react';

/** 逐字动效的 DOM 结构与 class 名与首页完全一致（样式来自 styles/lobby.css）。 */
const LETTERS = Array.from('GENERALS');

export interface WordmarkProps {
  /** 追加到 stage 上的类名，用于尺寸与位置覆盖 */
  className?: string;
  /** 无障碍朗读文本 */
  label?: string;
}

export function Wordmark({ className, label = 'GENERALS' }: WordmarkProps) {
  return (
    <div className={className ? `hero-wordmark-stage ${className}` : 'hero-wordmark-stage'}>
      <h1 className="hero-wordmark" aria-label={label}>
        {LETTERS.map((letter, index) => (
          <span
            key={`${letter}-${index}`}
            className="hero-wordmark-letter"
            data-letter={letter}
            style={{ '--letter-index': index } as CSSProperties}
            aria-hidden="true"
          >
            {letter}
          </span>
        ))}
      </h1>
    </div>
  );
}
