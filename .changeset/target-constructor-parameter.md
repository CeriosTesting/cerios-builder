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

The builder took `constructor.length === 0` to mean "this constructor takes no data", which is also true for `data = {}` and `...args`. It now observes which values the constructor actually reads while it runs. A value the constructor read and derived is kept; a value it never read is assigned afterwards. `constructor(data?: Partial<Person>)` already worked and gives the same result as before.

The constructor receives a `Proxy` of a private copy of the data, which only notes the reads. The copy stays an ordinary object: freezing, sealing, writing to it and copying its property descriptors work as with plain data, and a constructor that keeps it as one of its own properties (`this.props = data`) keeps the copy itself. Two differences can be observed:

- A constructor that keeps its data argument somewhere else (in an array, a nested object, a registry) keeps the proxy, which `structuredClone` rejects.
- A constructor that copies its data with `structuredClone` rejects the proxy too. The first build of such a class constructs it a second time with the plain copy; later builds construct it once, without a proxy.

This also fixes the opposite case: a field whose initializer gives a different value on every construction (`id = crypto.randomUUID()`, `createdAt = new Date()`), on a class whose constructor takes data but never touches that field. A value set for it through the builder was dropped and is now assigned.
