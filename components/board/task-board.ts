import {
  createChange,
  createRovingFocus,
  createTransfer,
  definePrimitive,
  spatialMove,
  type ChangeDetails,
  type TransferDraft,
  type TransferLists,
  type TransferReason,
} from '@ui-sdk/core'

export type TaskBoardMove = { key: string; from: string; to: string; index: number }

export type TaskBoardOptions = {
  lists?: TransferLists
  defaultLists?: TransferLists
  onListsChange?: (lists: TransferLists, details: ChangeDetails<TransferReason> & TaskBoardMove) => void
  order?: string[]
  accepts?: (key: string, list: string) => boolean
  disabled?: (key: string) => boolean
  label?: (key: string) => string | undefined
  listLabel?: (list: string) => string | undefined
  onOpen?: (key: string) => void
}

type TaskBoardState = { lists: TransferLists; moving: TransferDraft | null; focused: string | null }

// Columns of cards. A card moves between columns by drag, or with Space and the arrow keys; the app decides
// in `onListsChange` whether a move stands. Enter opens a card, since a card is a thread before it is a move.
export const taskBoard = definePrimitive({
  name: 'task-board',
  options: {
    lists: 'value',
    defaultLists: 'value',
    onListsChange: 'callback',
    order: 'list',
    accepts: 'callback',
    disabled: 'callback',
    label: 'callback',
    listLabel: 'callback',
    onOpen: 'callback',
  },
  controlled: ['lists'],
  state: (options: TaskBoardOptions): TaskBoardState => ({ lists: options.lists ?? options.defaultLists ?? {}, moving: null, focused: null }),
  sync: (options) => (options.lists === undefined ? {} : { lists: options.lists }),
  api: (context) => {
    const change = createChange(context)
    const roving = createRovingFocus<TaskBoardState, { value: string }>(context, { slot: 'card', key: 'focused', move: spatialMove() })
    const transfer = createTransfer<TaskBoardState>(context, {
      key: 'lists',
      draft: 'moving',
      set: (value, details) => change('lists', value, details),
      order: () => context.options().order ?? Object.keys(context.store.get().lists),
      accepts: (key, list) => context.options().accepts?.(key, list) ?? true,
      disabled: (key) => context.options().disabled?.(key) ?? false,
      label: (key) => context.options().label?.(key),
      listLabel: (list) => context.options().listLabel?.(list),
    })
    return {
      roving,
      transfer,
      open: (key: string) => context.options().onOpen?.(key),
      locked: (key: string) => context.options().disabled?.(key) ?? false,
    }
  },
  slots: (slot) => ({
    root: slot<{}, { lists: TransferLists; moving: string | null }>({
      state: (state, { api }) => ({ lists: api.transfer.lists(state), moving: state.moving?.key ?? null }),
    }),
    column: slot<{ value: string }>({
      props: { value: 'string' },
      attrs: () => ({ role: 'listbox' }),
      bind: (el, { api, key }) => api.transfer.bindList(el, key),
    }),
    card: slot<{ value: string }>({
      props: { value: 'string' },
      attrs: (state, part) => ({
        role: 'option',
        'aria-selected': String(part.api.transfer.moving(state, part.key)),
        // A card that can't move still opens, so it isn't disabled: it says so, and drops the grab cursor.
        'aria-description': part.api.locked(part.key) ? 'stays in this column' : undefined,
        'data-locked': part.api.locked(part.key) ? '' : undefined,
        tabindex: part.api.roving.tabIndex(state, part),
        'data-dragging': part.api.transfer.dragging(state, part.key) ? '' : undefined,
        style: 'user-select:none',
      }),
      press: ({ api, key }) => api.open(key),
      on: {
        keydown: (event, { el, api, key, store }) => {
          if (event.key === 'Enter' && !store.get().moving && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault()
            api.open(key)
            return
          }
          if (!api.transfer.keydown(event, key)) api.roving.keydown(event, el!)
        },
        // A finger scrolls the board and opens a card; it never drags one. A swipe that lifted a card would write
        // to the board by accident, so on a touch screen a card moves from its thread's menu instead.
        pointerdown: (event, { api, key }) => {
          if (event.pointerType !== 'touch') api.transfer.pointerdown(event, key)
        },
      },
      bind: (el, part) => {
        const cleanups = [part.api.roving.bind(el, part), part.api.transfer.bindItem(el, part.key)]
        return () => cleanups.forEach((cleanup) => cleanup())
      },
    }),
  }),
})
