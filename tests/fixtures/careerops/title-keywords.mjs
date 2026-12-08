// Synthetic stub of career-ops buildTitleFilter: case-insensitive substring match.
export function buildTitleFilter(titleFilter) {
  const pos = (titleFilter.positive ?? []).map((s) => s.toLowerCase());
  const neg = (titleFilter.negative ?? []).map((s) => s.toLowerCase());
  return (title) => {
    const t = String(title).toLowerCase();
    return pos.some((k) => t.includes(k)) && !neg.some((k) => t.includes(k));
  };
}
