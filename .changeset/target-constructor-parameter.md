---
"@cerios/cerios-builder": patch
---

Fix class builders overwriting a value the target constructor derived, when that constructor declares its parameter with a default value or as a rest parameter:

```ts
class Person {
	name: string;
	constructor(data: Partial<Person> = {}) {
		this.name = (data.name ?? "").toUpperCase();
	}
}

PersonBuilder.create().name("alice").build().name; // was "alice", is now "ALICE"
```

The builder took `constructor.length === 0` to mean "this constructor takes no data", which is also true for `data = {}` and `...args`. It now observes which values the constructor actually reads while it runs. A value the constructor read and derived is kept; a value it never read is assigned afterwards. `constructor(data?: Partial<Person>)` already worked and gives the same result as before. A constructor that freezes or seals the data object it is given (`this.props = Object.freeze(data)`), or copies its property descriptors, cannot be observed this way without leaving traces on the object; such a class is recognised on its first build and built as before.

This also fixes the opposite case: a field whose initializer gives a different value on every construction (`id = crypto.randomUUID()`, `createdAt = new Date()`), on a class whose constructor takes data but never touches that field. A value set for it through the builder was dropped and is now assigned.
