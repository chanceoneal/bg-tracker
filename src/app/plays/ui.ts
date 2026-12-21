/** Classes shared by the play screens, matching the rest of the app. */
export const ui = {
  heading: 'mt-[18px] mb-2 text-[13px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400',
  card: 'rounded-[14px] border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800',
  row: 'flex min-h-12 items-center gap-3 border-b border-gray-200 px-3.5 py-2 last:border-b-0 dark:border-gray-700',
  primary:
    'flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 font-semibold text-white ' +
    'hover:bg-blue-700 disabled:cursor-default disabled:opacity-50',
  secondary:
    'flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 font-semibold ' +
    'border-gray-200 bg-white text-gray-900 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700',
  quiet: 'flex min-h-11 w-full cursor-pointer items-center justify-center px-4 font-semibold text-blue-600 dark:text-blue-400',
  danger: 'flex min-h-11 cursor-pointer items-center justify-center gap-2 px-4 font-semibold text-red-600 dark:text-red-400',
  input:
    'min-h-11 rounded-lg border px-3 text-base outline-none focus:ring-2 focus:ring-blue-500 ' +
    'border-gray-200 bg-white text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100',
  chip: 'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 font-semibold',
  chipOn: 'border-blue-600 bg-blue-600 text-white',
  chipOff: 'border-gray-200 bg-white text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200',
  muted: 'text-gray-500 dark:text-gray-400',
  error: 'mt-2 text-[13px] text-red-600 dark:text-red-400',
  narrow: 'mx-auto max-w-[560px]',
};
