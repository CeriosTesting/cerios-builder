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

The builder took `constructor.length === 0` to mean "this constructor takes no data", which is also true for `data = {}` and `...args`, and assigned every value afterwards. For a constructor with `length` 0 it now observes which values the constructor reads while it runs: a value the constructor read and derived is kept, a value it never read is still assigned. A constructor that declares its parameter (`constructor(data?: Partial<Person>)`) is handled exactly as before.

To observe the reads, a constructor with `length` 0 receives a `Proxy` of a private copy of the data that only notes reads. The copy stays an ordinary object: freezing, sealing and writing to it work as with plain data, and a constructor that keeps it as one of its own writable properties (`this.props = data`) keeps the copy itself. Two differences can be observed for such a constructor:

- If it keeps its data argument somewhere else (a `#private` field, a frozen instance, an array, a registry), what it keeps is the proxy: a different object from the copy, which `structuredClone` rejects. Declaring the parameter without a default (`data?: Partial<Person>`) avoids this.
- If it copies its data with `structuredClone`, which rejects the proxy, the first build of the class constructs it a second time with the plain copy; later builds construct it once, without a proxy, and assign values as before.
