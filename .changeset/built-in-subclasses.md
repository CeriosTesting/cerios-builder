---
"@cerios/cerios-builder": patch
---

Fix copies losing the class of a value that extends a built-in, and filling the holes of an array.

```ts
class Stack extends Array<number> {
	peek(): number | undefined {
		return this[this.length - 1];
	}
}

const machine = MachineBuilder.create().stack(stack).build();
machine.stack.peek(); // TypeError: machine.stack.peek is not a function
```

- A class that extends `Array`, `Map`, `Set`, `Date`, `RegExp`, `URL` or `URLSearchParams` now comes out as that class, with its methods. It used to come out as the plain built-in while the type still promised the subclass. The fields the subclass adds to itself are copied too, so a method that uses one keeps working. As with any class instance, the constructor is not called and `#private` fields are not copied: give such a class a `builderClone` method. A subclass of `DataView`, of a typed array or of `ArrayBuffer` keeps its class and fields too; as JavaScript copies binary data through the value's own constructor, the `#private` fields of a typed array or `ArrayBuffer` subclass hold the values the constructor gives them.
- An array with holes (`[1, , 3]`) keeps them, and keeps its length. The holes used to become entries with the value `undefined`.

Two differences can be observed. A value that was a plain `Array` at runtime (while typed as the subclass) is now the subclass, and a copied sparse array is no longer strictly equal to a dense one with `undefined` in the same places. `toEqual` treats both the same as before; `toStrictEqual` tells them apart.

This applies to setters, seed data, `from()`, `clone()` and every build variant, on both auto builders.
