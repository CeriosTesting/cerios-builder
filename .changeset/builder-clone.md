---
"@cerios/cerios-builder": minor
---

Add `builderClone`, a symbol under which a class tells the builder how to copy its instances.

A builder deep-copies every value it holds. A class instance is copied by creating an object with the same prototype and copying its fields, which cannot work for a class that keeps state in `#private` fields, in a closure or in a `WeakMap`. The copy has no such state and its methods throw:

```ts
InvoiceBuilder.create().total(new Money(500)).build().total.cents;
// TypeError: Cannot read private member #cents from an object whose class did not declare it
```

The builder cannot detect such a class. Give the class a method under `builderClone` and the builder calls it instead of copying field by field:

```ts
import { builderClone } from "@cerios/cerios-builder";

class Money {
	#cents: number;
	constructor(cents: number) {
		this.#cents = cents;
	}
	get cents(): number {
		return this.#cents;
	}

	[builderClone](): Money {
		return new Money(this.#cents);
	}
}
```

The method is used wherever the builder copies a value: setters, seed data, `from()`, `clone()`, `buildPartial()` and every build variant, on both auto builders. Return a new instance, or `this` for a class that is safe to share. An instance returned as `this` is shared between the builder, the caller and every built object, so `buildDeepFrozen()` and `buildDeepSealed()` leave it alone. `Builder.from(instance)` and `new Builder(instance)` use the method too; when it returns `this`, the builder copies the instance field by field instead, so it never builds from or freezes the caller's instance. The method has to return an object; any other result is ignored and the value is copied field by field. A class without the method is copied as before.
