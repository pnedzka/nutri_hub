/** The cover of a news post; without one, the same tile with our logo everywhere (review of the views, 23.12.2026, K10). */
export function NewsCover({ url, className = '' }: { url: string | null | undefined; className?: string }) {
  if (url) return <img src={url} alt="" loading="lazy" className={`bg-gray-100 object-cover ${className}`} />;
  return (
    <span className={`flex items-center justify-center bg-gradient-to-br from-white to-[#F3E4E4] ${className}`} data-testid="no-cover" aria-hidden="true">
      <img src="/logo.png" alt="" loading="lazy" className="w-1/2 max-w-40 opacity-80" />
    </span>
  );
}
