/**
 * The one look of a filter or a choice among a few buttons (Paweł, 23.12.2026, D3): the active one has a red border
 * and a light background. Switching between views of a page is ViewTabs (src/components/ModuleTabs.tsx) instead.
 */
export const chipClass = (active: boolean) =>
  `inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm font-medium transition-colors sm:min-h-9 pointer-coarse:min-h-11 ${
    active ? 'border-[#CC1F1F] bg-red-50 text-[#CC1F1F]' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50'
  }`;
