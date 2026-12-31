// Items gathered under a key, with keys in the order each was first seen.

import { Maybe } from "../../kernel/maybe.ts";

export const groupedBy = <Key, Item>(items: readonly Item[], keyOf: (item: Item) => Key): ReadonlyMap<Key, readonly Item[]> =>
  items.reduce((groups, item) => {
    const key = keyOf(item);
    return new Map([...groups, [key, [...Maybe.fromNullable(groups.get(key)).unwrapOr([]), item]]]);
  }, new Map<Key, readonly Item[]>());
