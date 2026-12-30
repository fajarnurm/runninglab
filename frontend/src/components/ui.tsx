import React from "react";

export function Card(props: {
  title?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <section className={`card ${props.className ?? ""}`} style={props.style}>
      {(props.title || props.right) && (
        <div className="card-head">
          <h3>{props.title}</h3>
          {props.right}
        </div>
      )}
      {props.children}
    </section>
  );
}

export function Stat(props: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  hint?: React.ReactNode;
  tone?: "good" | "warn" | "bad" | "neutral";
}) {
  return (
    <div className={`card stat tone-${props.tone ?? "neutral"}`}>
      <h3>{props.label}</h3>
      <div className="value">
        {props.value} {props.unit && <span className="unit">{props.unit}</span>}
      </div>
      {props.hint && <div className="hint">{props.hint}</div>}
    </div>
  );
}

export function Badge(props: { children: React.ReactNode; tone?: string }) {
  return <span className={`badge ${props.tone ?? ""}`}>{props.children}</span>;
}

export function Segmented<T extends string>(props: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented">
      {props.options.map((o) => (
        <button
          key={o.value}
          className={props.value === o.value ? "active" : ""}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return <div className="loading">{label}</div>;
}

export function ErrorBox({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  return (
    <div className="card errbox">
      <div>Error: {msg}</div>
      {onRetry && (
        <button className="ghost" onClick={onRetry} style={{ marginTop: 10 }}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="muted">{children}</p>;
}

export function Delta({ value, invert }: { value: number; invert?: boolean }) {
  const good = invert ? value < 0 : value > 0;
  const tone = Math.abs(value) < 1 ? "" : good ? "ok" : "warn-t";
  return (
    <span className={`delta ${tone}`}>
      {value > 0 ? "▲" : value < 0 ? "▼" : "±"} {Math.abs(value).toFixed(1)}%
    </span>
  );
}
