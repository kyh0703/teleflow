import { create, type StateCreator } from 'zustand';
import {
  devtools,
  persist,
  subscribeWithSelector,
  type DevtoolsOptions,
  type PersistOptions,
} from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { workspaceStorageKey } from '@/features/workspaces/storage';

export const createStore = <T extends object>(
  initializer: StateCreator<
    T,
    [
      ['zustand/immer', never],
      ['zustand/subscribeWithSelector', never],
      ['zustand/devtools', never]
    ]
  >,
  options: DevtoolsOptions
) =>
  create<
    T,
    [
      ['zustand/immer', never],
      ['zustand/subscribeWithSelector', never],
      ['zustand/devtools', never]
    ]
  >(immer(subscribeWithSelector(devtools(initializer, options))));

export const createPersistStore = <T extends object>(
  initializer: StateCreator<
    T,
    [
      ['zustand/immer', never],
      ['zustand/subscribeWithSelector', never],
      ['zustand/devtools', never],
      ['zustand/persist', unknown]
    ]
  >,
  options: PersistOptions<T, Partial<T>>
) =>
  create<
    T,
    [
      ['zustand/immer', never],
      ['zustand/subscribeWithSelector', never],
      ['zustand/devtools', never],
      ['zustand/persist', unknown]
    ]
  >(
    immer(
      subscribeWithSelector(devtools(persist(initializer, {
        ...options,
        name: workspaceStorageKey(options.name),
      }), options))
    )
  );
