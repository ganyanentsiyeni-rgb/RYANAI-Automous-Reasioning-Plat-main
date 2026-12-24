"use client";

export type AgentReadyTaskFilterValue =
  | "all"
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

const options: { value: AgentReadyTaskFilterValue; label: string }[] = [
  { value: "all", label: "All tasks" },
  { value: "queued", label: "Queued" },
  { value: "running", label: "Running" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
  { value: "cancelled", label: "Cancelled" },
];

export function AgentReadyTaskFilter({
  value,
  onChange,
}: {
  value: AgentReadyTaskFilterValue;
  onChange: (value: AgentReadyTaskFilterValue) => void;
}) {
  return (
    <label className="sr-only" htmlFor="agent-ready-task-filter">
      Filter tasks
      <select
        id="agent-ready-task-filter"
        aria-label="Filter tasks"
        value={value}
        onChange={(event) => {
          const nextValue = event.currentTarget.value;
          if (options.some((option) => option.value === nextValue)) {
            onChange(nextValue as AgentReadyTaskFilterValue);
          }
        }}
        className="rounded-lg border border-white/10 bg-slate-950 px-2 py-1.5 text-xs text-slate-200"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
