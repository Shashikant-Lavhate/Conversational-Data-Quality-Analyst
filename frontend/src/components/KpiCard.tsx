import React from "react";

interface KpiCardProps {
  label: string;
  value: string | number;
  sublabel?: string;
  tone?: "default" | "success" | "danger" | "accent";
  onClick?: () => void;
}

export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  sublabel,
  tone = "default",
  onClick,
}) => {
  const toneClasses = {
    default: "text-[#0f343a]",
    success: "text-teal-700",
    danger: "text-rose-700",
    accent: "text-[#0d7c82]",
  }[tone];

  return (
    <div
      onClick={onClick}
      className={`rounded-xl border border-[#d6e2e4] bg-white px-4 py-3.5 shadow-sm transition ${
        onClick ? "cursor-pointer hover:border-[#0d7c82] hover:shadow" : ""
      }`}
    >
      <div className="text-xs font-medium text-[#4a666c]">{label}</div>
      <div className={`mt-1.5 text-2xl font-bold tracking-tight ${toneClasses}`}>
        {value}
      </div>
      {sublabel && (
        <div className="mt-1 text-[11px] text-[#5e787e]">{sublabel}</div>
      )}
    </div>
  );
};
