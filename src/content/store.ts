import type { AppError } from "../shared/result.ts";
import { DEFAULT_PREFS } from "../shared/types.ts";
import type { Prefs, TaskList, Todo } from "../shared/types.ts";

export type Status = "idle" | "loading" | "ready" | "not-configured" | "auth" | "no-lists" | "error";

/** UI state. Clear an optional value by setting it to `undefined`. */
export interface State {
  readonly open: boolean;
  readonly status: Status;
  readonly username: string | undefined;
  readonly prefs: Prefs;
  readonly lists: readonly TaskList[];
  readonly currentListHref: string | undefined;
  readonly todos: readonly Todo[];
  readonly todosLoaded: boolean;
  readonly fetchedAt: number | undefined;
  readonly syncing: boolean;
  readonly offline: boolean;
  readonly error: AppError | undefined;
  readonly editingHref: string | undefined;
  readonly completedLimit: number;
  readonly menuOpen: boolean;
}

export type Listener = (s: State, prev: State) => void;

export interface Store {
  readonly get: () => State;
  readonly set: (patch: Partial<State>) => void;
  readonly subscribe: (l: Listener) => () => void;
}

export const initialState: State = {
  open: false,
  status: "idle",
  username: undefined,
  prefs: DEFAULT_PREFS,
  lists: [],
  currentListHref: undefined,
  todos: [],
  todosLoaded: false,
  fetchedAt: undefined,
  syncing: false,
  offline: false,
  error: undefined,
  editingHref: undefined,
  completedLimit: 100,
  menuOpen: false,
};

export const currentList = (s: State): TaskList | undefined => s.lists.find((l) => l.href === s.currentListHref);

export function createStore(initial: State = initialState): Store {
  let state = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => state,
    set: (patch) => {
      const prev = state;
      state = { ...prev, ...patch };
      for (const l of listeners) l(state, prev);
    },
    subscribe: (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}
