export const uiShortcuts = {
  'ui-status':
    'bg-panel text-chip border-line-strong/60 tabular-nums text-2.75 leading-4 py-1 short:py-0.5 hover:bg-raised focus-visible:outline-accent',
  'ui-popup': 'overflow-auto rounded-lg border border-line-strong bg-panel shadow-xl max-w-[calc(100vw-1rem)]',
  'ui-empty': 'text-muted p-3',
  'ui-empty-list': 'p-5 text-muted text-center',
  'ui-empty-center': 'h-full grid place-items-center text-muted',
  'ui-dialog-overlay': 'fixed inset-0 bg-black/50',
  'ui-dialog': 'fixed [inset:var(--dialog-inset,0)] m-auto shadow-xl text-sm text-strong',
  'ui-question': 'ui-dialog ui-panel h-fit max-h-[calc(var(--dialog-height)*0.9)] max-w-[calc(var(--dialog-width)-2rem)] p-4',
  'ui-history-panel': 'ui-dialog ui-panel h-fit max-h-[calc(var(--dialog-height)*0.94)] max-w-[calc(var(--dialog-width)-1rem)] flex flex-col',
  'ui-history-actions': 'flex flex-wrap items-center justify-end gap-2 border-t border-line-strong px-4 py-3 short:py-1',
  'ui-dialog-footer': 'flex items-center gap-2 shrink-0 px-3 py-2 border-t border-line',
  'ui-panel': 'bg-panel border border-line-strong/60 rounded-2.75 min-w-0 min-h-0',
  'ui-table-head': 'bg-raised border-y border-line-strong text-chip text-xs leading-tight',
  'ui-product-head': 'ui-table-head ctl-row sticky top-0 z-2',
  'ui-tracking-counts': 'ml-auto flex flex-wrap justify-end items-center gap-2 @max-xs:gap-1 @max-sm:basis-full',
  'ui-shop-arrow': '-rotate-90 group-aria-expanded/shop:rotate-0',
  'ui-viewport': 'size-full overscroll-contain',
  'ui-scroll': 'min-h-0 overflow-auto overscroll-contain scrollbar-thin',
  'ui-badge': 'inline-flex items-center gap-0.5 rounded px-1 py-0.25 font-medium leading-tight text-2.75',
  'ui-row': 'flex items-center min-w-0 gap-2 text-3.25',
  'ui-focus': 'focus-visible:(outline-2 -outline-offset-2 outline-accent)',

  // Pair a purpose with one named size. Segments and tabs inherit the height of their group.
  'ctl-standard': 'h-8',
  'ctl-compact': 'h-7',
  'ctl-icon': 'size-8',
  'ctl-icon-compact': 'size-7',
  'ctl-tabs': 'h-10',
  'ctl-tabs-compact': 'h-9',
  'ctl-row': 'min-h-9',
  'ctl-row-compact': 'min-h-8',
  'ctl-target': 'min-h-12',
  'ctl-setting': 'min-h-14',
  'ctl-setting-title': 'flex gap-2 items-center bg-raised text-chip font-semibold py-1.5 px-3 border-b border-line',
  'ctl-setting-row': 'ctl-setting flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 border-b border-line',
  'ctl-setting-copy':
    'min-w-0 flex-1 basis-30 max-sm:basis-24 text-base font-medium wrap-anywhere [&_small]:(block mt-0.5 text-xs font-normal) [&>div]:(block mt-0.5 text-xs font-normal) [&_small:not(.text-bad)]:text-muted',
  'ctl-check': 'size-4',
  'ctl-option': 'min-h-8 pointer-coarse:min-h-10',
  'ctl-focus': 'focus-visible:(outline-2 outline-offset-2 outline-[var(--colors-focus)])',
  'ctl-action':
    'ctl-focus inline-flex items-center justify-center flex-none gap-1 rounded-lg border border-line-strong bg-raised text-chip text-sm whitespace-nowrap cursor-pointer enabled:hover:bg-hover enabled:active:brightness-90 disabled:(cursor-default opacity-50)',
  'ctl-danger': 'ctl-focus bg-bad text-panel font-semibold rounded-lg px-3 cursor-pointer hover:brightness-110',
  'ctl-button': 'ctl-action px-3',
  'ctl-toast-close':
    'ctl-focus ctl-icon-compact inline-flex items-center justify-center flex-none rounded-lg border-0 bg-transparent text-muted hover:text-text cursor-pointer [&>svg]:[stroke-width:2.5]',
  'ctl-primary':
    'ctl-focus inline-flex items-center justify-center flex-none gap-1 rounded-lg px-3 bg-[var(--colors-primary)] text-on-accent font-semibold text-sm whitespace-nowrap cursor-pointer enabled:hover:brightness-95 enabled:active:brightness-90 disabled:(cursor-default opacity-50)',
  'ctl-field':
    'inline-flex min-w-0 items-center border border-line-strong rounded-lg text-strong text-sm bg-panel focus-within:(outline-2 outline-offset-2 outline-[var(--colors-focus)]) data-[disabled]:opacity-50',
  'ctl-step':
    'grid place-items-center h-full aspect-square flex-none text-base text-chip cursor-pointer enabled:hover:bg-hover enabled:active:bg-raised disabled:(opacity-40 cursor-default) focus-visible:(outline-2 -outline-offset-2 outline-[var(--colors-focus)])',
  // One width for both buttons, up to five digits and the localized unit.
  'ctl-number-width': 'w-36 shrink-0',
  'ctl-number-field': 'ctl-field ctl-standard ctl-number-width',
  'ctl-number-unit': 'h-full min-w-0 flex-1 text-right text-strong pr-1 outline-none tabular-nums',
  'ctl-number': 'h-full min-w-0 flex-1 text-center text-strong outline-none tabular-nums',
  'ctl-tab':
    'inline-flex items-center justify-center gap-1 h-full px-3 relative whitespace-nowrap text-sm text-muted cursor-pointer hover:bg-hover aria-selected:(text-accent font-semibold) aria-selected:hover:text-[var(--colors-selected-text)] aria-selected:after:(content-empty absolute inset-x-0 bottom-0 h-0.5 bg-accent) focus-visible:(outline-2 -outline-offset-4 outline-[var(--colors-focus)])',
  'ctl-segments': 'inline-flex rounded border border-line-strong divide-x divide-line-strong',
  'ctl-segment':
    'h-full px-3 first:rounded-l last:rounded-r text-sm text-chip cursor-pointer hover:bg-hover aria-pressed:(bg-[var(--colors-selected)] text-[var(--colors-selected-text)] font-semibold) focus-visible:(outline-2 -outline-offset-2 outline-[var(--colors-focus)])',
  'ctl-switch': 'ctl-track w-9 h-5 max-sm:(w-7 h-4)',
  'ctl-switch-medium': 'ctl-track w-6.5 h-4 [--travel:0.625rem]',
  'ctl-switch-small': 'ctl-track w-6 h-3.5',
  'ctl-track':
    'ctl-focus flex-none flex items-center p-0.5 rounded-full cursor-pointer bg-muted aria-checked:bg-[var(--colors-switch)] disabled:(opacity-50 cursor-default)',
  'ctl-thumb':
    'block h-full aspect-square rounded-full bg-panel data-[state=checked]:(bg-[var(--colors-thumb)] translate-x-[var(--travel,100%)]) motion-safe:(transition-transform duration-150)',
}
