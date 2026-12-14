# @cerios/cerios-builder

## 2.0.0

### Major Changes

- ff2fd01: A builder shows the values set so far. A builder had no visible properties, which hid a forgotten `.build()`:

  - `.customer(customerBuilder)` built `customer: {}`, losing every value, and `JSON.stringify` printed it without complaint.
  - `toEqual`, `toStrictEqual` and `assert.deepStrictEqual` found any two builders of a class equal.
  - `console.log(builder)` printed `UserBuilder {}`.

  A builder now shows its values under a symbol-keyed property: `console.log` prints them, and deep equality compares them. A builder among the values stays that builder in what is built, so `JSON.stringify` of the built object throws `BUILDER_SERIALIZED`, and `buildDeepFrozen()` leaves the builder unfrozen. No property name is taken: `Object.keys(builder)` stays empty, and the values cannot be changed through that property.

  **Breaking:** a test that compared two builders with different values passed by accident and now fails; compare the built objects instead.

- ff2fd01: `CeriosClassAutoBuilder(Class, { construct })` builds a class whose constructor does not take one data object: positional parameters, required arguments or an abstract base class. `construct` receives a copy of the values set so far and returns the instance; nothing is assigned to it afterwards. It runs in every build method except `buildPartial()`, after the runtime checks (or before them, when a runtime required field is not set on the builder), and must return an instance of the class (otherwise `INVALID_OPTIONS`). The base class is memoised per class and per `construct` function. New exported types: `ClassAutoBuilderOptions<T>` and `ClassConstructFunction<T>`.

  A second argument to `CeriosClassAutoBuilder` that is not such an options object, or one with an unknown key, throws `INVALID_OPTIONS`; 1.x ignored it.

- ff2fd01: A class builder's runtime `requiredFields` now count a value the class supplies itself. A required field the builder did not set is looked up on the instance before it is reported as missing, so a field initializer or a value the constructor derives satisfies it:

  ```ts
  class Ticket {
  	status: string = "open";
  	title!: string;
  }

  new TicketBuilder(undefined, { requiredFields: ["status", "title"] })
  	.title("Broken")
  	.buildWithoutCompileTimeValidation();
  // threw "Missing required fields: status", now builds { status: "open", title: "Broken" }
  ```

  What this changes for existing code:

  - A build that threw `MISSING_REQUIRED_FIELDS` for a field the class supplies now succeeds.
  - When a required field is not set on the builder, the class is constructed before the build fails or succeeds. 1.x failed without constructing it.
  - If the constructor throws while a required field is not set, the build throws a `CeriosBuilderError` (`MISSING_REQUIRED_FIELDS`) listing the fields the builder did not set, with the constructor's error as `cause`, instead of letting the constructor's error through.
  - A builder that sets every required field is checked as before, without constructing the class first. Validators still receive the collected values. The object builder is not affected.

- ff2fd01: On a class builder, the helper types and the removal methods work with the properties a setter can set: the writable data properties, which `build()` checks. The new export `WritableDataProperties<T>` names them.

  - `BuilderComposerFromFactory` no longer demands a getter or a `readonly` field, which nothing can set.
  - **Breaking:** `BuilderWith<B, S>` and `BuilderWithout<B, S>` reject a method, a getter or a `readonly` field in `S`, and the editor no longer suggests them inside the quotes. `removeRequiredProperty()` and `removeOptionalProperty()` reject a getter or a `readonly` field; removing one left the builder unable to build.
  - The record form of `requiredFields` no longer has to list a getter or a `readonly` field. It may still list a `readonly` field to have the runtime check require it. `RequiredFieldsRecord` and `BuilderInit` take an optional last type argument for this, the properties a setter can set.

- ff2fd01: Type a class builder's validators without the class's methods. An `addValidator()` validator, and one in the constructor's `validators` option, runs before the class is instantiated and receives the collected values, which never include the methods. Its parameter is now `Partial<DataPropertiesOnly<Person>>` instead of `Partial<Person>`:

  ```ts
  new PersonBuilder().addValidator((p) => p.isAdult?.() ?? "not an adult");
  // was accepted and always failed at runtime; now a compile error
  ```

  The same applies to `addValidator()` inside a base-builder function (`ClassAutoBuilderBase`). A validator that calls a method of the class no longer compiles; move that check to `addInstanceValidator()`, which receives the instance. A validator written as a function with a `Partial<Person>` parameter still compiles. `BuilderInit<T, P, Data>` now types its `validators` with `Data`, which is `T` for object builders, so `CeriosAutoBuilder` is not affected.

- ff2fd01: `clearOptionalProperties()` throws a `CeriosBuilderError` with the new code `REQUIRED_FIELDS_NOT_CONFIGURED` when the builder has no configured `requiredFields`.

  It keeps the properties listed in the runtime `requiredFields`, because types do not exist at runtime. Without that list it used to remove every property, while `build()` still compiled, so a builder typed as complete built an empty object:

  ```ts
  class UserBuilder extends CeriosAutoBuilder<User>() {} // no requiredFields

  UserBuilder.create().id("1").name("Alice").clearOptionalProperties().build();
  // was {} typed as User, now throws
  ```

  Configure the required fields, preferably in the record form that the compiler checks against the type: `super(data, { requiredFields: { id: true, name: true } })`. To keep clearing every property, configure an empty list: `requiredFields: []`.

- ff2fd01: Clearer messages in the editor and at run time. Every existing error message still starts with the same text. **Breaking:** the setter return type `InternalBuilderStep` is removed; see below.

  - **`build()` inside your own builder method now names the required properties.** Calling `this.build()` in a builder method used to show a truncated error (`MissingRequiredProperties<RemovedKeysOf<this> | ... | ... | ...>`). It now reads:

    ```text
    The 'this' context of type 'this' is not assignable to method's 'this' of type 'RequiredPropertiesNotSet<"id" | "name" | "role", this, ...>'.
    ```

    The new `RequiredPropertiesNotSet` type is exported. Its documentation explains why this happens and the three ways to fix it. Errors at a normal call site are unchanged (`MissingRequiredProperties<"name" | "role">`).

  - **Readable setter type in hovers and errors.** The type every generated setter returns now shows as `BuilderWithProperty<UserBuilder, User, "id">` ("a `UserBuilder` with `id` set") instead of `InternalBuilderStep<...>`. Class builders' setters return it too. It is exported. The former name, `InternalBuilderStep`, is removed in this release (see MIGRATION.md).

  - **Plain-language documentation** on the build methods and on `MissingRequiredProperties`, which is what hovering them in the editor shows.

  - **Hints in runtime errors.** "Missing required fields" errors now end with a pointer to `buildUnsafe()` / `buildPartial()` for intentionally incomplete objects. When a validator fails by returning `false`, the message suggests returning an error message string instead. `missingFields` and `validationErrors` are unchanged.

  - **README:** a new "Understanding Error Messages" section, and a note that TypeScript 7 (native) does not yet show a property's documentation comment when you hover its setter. TypeScript 6 and earlier do. Ctrl+Click works in both.

- ff2fd01: Declare the supported versions: Node.js 20 or later (`"engines": { "node": ">=20" }`) and TypeScript 5.4 or later. 1.x declared neither.

  CI now runs the test suite and a smoke test of the built package on Node 20, 22, 24 and 26, and type-checks with TypeScript 5.4, 6 and 7. TypeScript 5.3 and older cannot compile the base-builder function pattern (`AutoBuilderBase` / `BuilderExtension`). npm and pnpm only warn about an unsupported Node version unless `engine-strict` is set; Yarn 1 refuses to install.

- ff2fd01: Stop reserving the names of the builder's internal members. A builder's state now lives outside the builder and its helpers are module functions, so a builder has no internal members at runtime and a property named like a 1.x internal gets a setter under its own name:

  ```ts
  type Doc = { snapshot: string; _actual: string };

  new DocBuilder().snapshot("v1")._actual("x").build();
  // 1.x: snapshotProp("v1")._actualProp("x")
  ```

  This applies to `createBuilder`, `instantiateBuilder`, `getClassConstructor`, `validateRequiredFields`, `runValidators`, `assertValid`, `instantiate`, `snapshot`, `_actual`, `_requiredFields`, `_validators` and `_classConstructor`. TypeScript reports every `<name>Prop()` call that no longer exists. Code that read a builder's internal fields at runtime (`(builder as any)._actual`) no longer finds them; use `buildPartial()`. A builder method detached from its builder (`const { build } = builder; build()`) throws a `TypeError` that says so.

  Setters and builds are slightly faster: a copy-on-write step copies fewer properties.

- ff2fd01: Add `addInstanceValidator()` to class builders: a validator that runs on the built instance.

  A validator added with `addValidator()` runs before the class is instantiated and receives the values collected so far. It cannot call a method, read a getter, or see anything the constructor derives. (Its parameter type no longer lists the methods, see `class-validator-type`, but TypeScript cannot leave out getters.) `addInstanceValidator()` runs afterwards, on the instance the build method is about to return:

  ```ts
  class OrderBuilder extends CeriosClassAutoBuilder(Order) {
  	static create() {
  		return new OrderBuilder().addInstanceValidator((order) => order.total >= 0 || "Total must not be negative");
  	}
  }

  OrderBuilder.create()
  	.lines([{ price: 10 }])
  	.discount(25)
  	.build();
  // CeriosBuilderError: Validation failed: Total must not be negative
  ```

  - It returns the same as any validator: `true`, `false`, or a message, and a failure is a `CeriosBuilderError` with `validationErrors`. The number in `Validator #2 returned false` is the validator's position among all validators added to the builder, of either kind.
  - It runs in the build variants that validate at runtime (`build()`, `buildWithoutCompileTimeValidation()`, and the frozen and sealed variants, before the result is frozen or sealed), after the required-field check and the `addValidator()` validators have passed. When a runtime required field is not set on the builder, the class is constructed before those checks, to see whether it supplies the value. `buildUnsafe()`, `buildWithoutRuntimeValidation()` and `buildPartial()` skip it.
  - It is carried through setters, `clone()` and the other copy-on-write methods, and is available inside a base-builder function (`ClassAutoBuilderBase`).
  - It is available on `CeriosClassAutoBuilder`. A plain-object builder has no instance, so it does not have the method.

  Nothing changes for existing validators. **Breaking:** `addInstanceValidator` is now a reserved builder name, so a target type with a property literally named `addInstanceValidator` gets the setter `addInstanceValidatorProp`.

- ff2fd01: A builder given to a test matcher matches only an equal builder. Vitest, Jest, Playwright and Jasmine call `asymmetricMatch` on the expected value to recognise matchers such as `expect.anything()`. An auto builder answered that name with a generated setter, whose truthy result read as "equal", and Vitest's `toMatchObject` compared none of a builder's keys. A builder passed to a matcher by mistake, typically a forgotten `.build()`, therefore matched anything:

  ```ts
  const expected = UserBuilder.create().id("1").name("Alice"); // .build() forgotten

  expect({ a: { b: 1 } }).toMatchObject({ a: expected }); // passed
  expect([1]).toContainEqual(expected); // passed in Jest
  expect({ id: "999" }).toEqual(expected); // "Unexpected return from a matcher function." in Jest
  ```

  These now fail with the framework's normal "not equal" message. **Breaking:** `expect(builder).toEqual(expect.any(UserBuilder))` fails too, because the frameworks compare two matchers structurally; use `toBeInstanceOf(UserBuilder)`.

  `asymmetricMatch` is a reserved builder name, like `then` and `toJSON`: a property literally named `asymmetricMatch` on the type being built is set with `asymmetricMatchProp`, like every other property named after a builder member. An `asymmetricMatch` method your builder subclass declares itself is still used.

- ff2fd01: `JSON.stringify(builder)` throws a `CeriosBuilderError` with the new code `BUILDER_SERIALIZED`, instead of serialising the builder's internal fields.

  A builder reaching `JSON.stringify` is almost always a forgotten `.build()`: a request body or log line built from it used to go out as `{"_actual":{...},"_validators":[]}` without any error.

  ```ts
  await request.post("/users", { data: UserBuilder.create().id("1") }); // throws now, .build() is missing
  ```

  Serialise `builder.build()`, or `builder.buildPartial()` for what has been set so far. A `toJSON()` method your builder subclass declares itself is still used. Vitest, Jest, Playwright and Jasmine do not call `toJSON` when they print a failing value, so assertion messages are unchanged.

- ff2fd01: A required-field path into a read-only array or tuple names its elements only. `"lines.0"` and `"pair.1"` compile, where they were rejected although `"lines.0.sku"` was accepted. **Breaking:** `"lines.map"`, `"lines.length"` and the other members of the array no longer compile; they never named a property the builder could check.
- ff2fd01: Remove the API that 1.x deprecated. MIGRATION.md has a before/after for each item.

  - `CeriosBuilder` and `CeriosClassBuilder`, the hand-written builder base classes, are no longer exported. Extend `CeriosAutoBuilder<T>()` or `CeriosClassAutoBuilder(Class)` instead. With them go `setProperties`, `setNestedProperty`, `addToArrayProperty`, `getRequiredTemplate` and `CeriosClassBuilder.from(Class, instance)`.
  - A builder that declares or inherits `static requiredTemplate` or `static requiredDataProperties` now throws a `CeriosBuilderError` (code `INVALID_OPTIONS`) when it is constructed, instead of being honoured. Pass the fields to the constructor: `super(data, { requiredFields: [...] })`.
  - The internal constructor shapes are refused with the same error: required fields as the second argument (`new Builder(data, ["id"])`) and a class as the first argument of a class builder (`new Builder(Person, data)`).
  - These helper types are removed: `BuilderStep`, `ClassBuilderStep`, `BuilderPreset`, `ClassBuilderPreset`, `BuilderComposer`, `ClassBuilderComposer`, `BuildGate`, `ClassBuildGate`, `InternalBuilderStep`, `InternalClassBuilderStep`, `RequiredFieldsTemplate`, `CeriosBrand`, `CeriosClassBrand` and `BuilderType`.
  - A property named `setProperties`, `setNestedProperty`, `addToArrayProperty` or `getRequiredTemplate` now gets a setter under its own name. In 1.x it got `setPropertiesProp` and so on.

- ff2fd01: Fix self-referencing types failing to compile. A type that refers to itself, such as `interface Category { parent?: Category }`, made the builder class declaration fail with `TS2589: Type instantiation is excessively deep and possibly infinite`, for both `CeriosAutoBuilder` and `CeriosClassAutoBuilder`. `Path<T>` / `ClassPath<T>`, the types behind the array form of `requiredFields`, followed the self-reference without end.

  A path now stops at a type it already passed through, so `"parent"` is a valid path for `Category` and `"parent.name"` is not. Types that refer to each other work the same way.

  A path also stops at built-in values (`Date`, `RegExp`, `Map`, `Set`, `WeakMap`, `WeakSet`, `Promise`, `ArrayBuffer`, `DataView`, typed arrays) and at functions. A `readonly` array or tuple is still followed, so `"lines.0.sku"` keeps working. `Error` is not one of them: a type with just `name` and `message` is assignable to it, and such a type keeps its nested paths. Before, their members were accepted and suggested as paths, for example `setRequiredFields(["createdAt.getTime"])`. **Breaking:** such a path no longer compiles. Paths are followed at most 12 levels deep.

- ff2fd01: One set of helper types for both auto builders. `BuilderWith`, `BuilderWithout`, `BuilderWithProperty` and `BuilderComposerFromFactory` work on class builders, and class builders' setters return `BuilderWithProperty`. On a class builder the keys are its data properties, and `BuilderWith<PersonBuilder>` means every data property.

  **Breaking:** the `Class` variants are removed. Rename, keeping the type arguments: `ClassBuilderWith` → `BuilderWith`, `ClassBuilderComposerFromFactory` → `BuilderComposerFromFactory`, `InternalClassBrand` → `InternalBuilderBrand`. The class brand no longer has a `__classBuilderBrand` property, and a conditional type testing for `InternalBuilderBrand` now matches class builders too.

  `ClassAutoBuilderBase`, `ClassAutoBuilderApi`, `ClassAutoBuilderConstructor` and `ClassAutoSetters` stay: they take the type being built, not a builder, and a class type cannot be told apart from an object type.

- ff2fd01: A validator that throws is now reported as a failed validation instead of passing the error through.

  ```ts
  builder.addValidator((user) => user.email.includes("@") || "Invalid email").build();
  // before: TypeError: Cannot read properties of undefined (reading 'includes')
  // now:    CeriosBuilderError: Validation failed: Validator #0 threw: Cannot read properties of undefined (reading 'includes')
  ```

  - The build throws a `CeriosBuilderError` with code `"VALIDATION_FAILED"`. Its message and `validationErrors` name the validator and what it threw.
  - The error the validator threw is the `cause` (the first one, when several validators throw).
  - The other validators still run, so their messages are in the same error.
  - The same applies to `addInstanceValidator()` validators on class builders.

  **Breaking:** code that catches the error a validator throws (for example a `TypeError`) receives a `CeriosBuilderError` instead. The original error is its `cause`.

### Minor Changes

- ff2fd01: Shared methods in a base-builder function can now call `setProperty()`. This lets them set a base property that has no generated setter: a symbol-keyed property, or one named after a builder method (such as `build`). The call counts toward the build gate the same way the generated setter for that key does. In a `ClassAutoBuilderBase` view it accepts only the writable data properties.
- ff2fd01: Add `builderClone`, a symbol under which a class tells the builder how to copy its instances.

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

- ff2fd01: Add `BuilderWithout`, the counterpart of `BuilderWith` for custom methods that remove properties:

  ```ts
  class UserBuilder extends CeriosAutoBuilder<User>() {
  	withoutName(): BuilderWithout<this, "name", UserBuilder> {
  		return this.removeRequiredProperty("name");
  	}
  }

  UserBuilder.from(validUser).withoutName().buildUnsafe();
  ```

  They take the same arguments as `BuilderWith`: the builder (`this` in an instance method), the keys the method removes, and the builder class so the keys autocomplete. List required and optional keys alike. A removed required key keeps `build()` and the other compile-time-checked build variants unavailable, as `removeRequiredProperty` does. A removed optional key changes nothing at the type level, as `removeOptionalProperty` does. Before this, the return type had to be written as `this & RemovedRequiredProperties<"name">`. That type stays exported and is exactly what `BuilderWithout<this, "name", UserBuilder>` resolves to.

  A method that chains several required removals, `this.removeRequiredProperty("id").removeRequiredProperty("name")`, can be annotated `BuilderWithout<this, "id" | "name", UserBuilder>`, and `build()` on its result names both as missing.

  Base-builder functions (`AutoBuilderBase` / `ClassAutoBuilderBase`) can now call `removeRequiredProperty()` and `clearOptionalProperties()` in shared methods, and annotate them with `BuilderWithout<this, "postId">`. A removal there counts against every derived builder's build gate. `removeOptionalProperty()` is not available there: a derived type may make an optional base property required, and its builder then no longer accepts that key.

  Nothing that compiled before stops compiling, and nothing changes at runtime. The signatures of `removeRequiredProperty`, `removeOptionalProperty` and `clearOptionalProperties` are unchanged, so subclasses that override them keep compiling.

- ff2fd01: Every error the builders raise is now a `CeriosBuilderError`, and it says what kind of failure it is in a new `code` property. An error thrown by the class constructor or `construct` is not the builder's own and passes through unchanged.

  ```ts
  try {
  	builder.build();
  } catch (error) {
  	if (error instanceof CeriosBuilderError && error.code === "MISSING_REQUIRED_FIELDS") {
  		// ...
  	}
  }
  ```

  - `code` is one of `"MISSING_REQUIRED_FIELDS"`, `"VALIDATION_FAILED"`, `"INVALID_OPTIONS"`, `"UNSAFE_PROPERTY_KEY"`, `"READ_ONLY_ACCESSOR"`, `"REQUIRED_FIELDS_NOT_CONFIGURED"` and `"BUILDER_SERIALIZED"`. Its type is exported as `CeriosBuilderErrorCode`.
  - Invalid constructor options and an unsafe property key (`__proto__`) used to throw a plain `Error`. They throw a `CeriosBuilderError` now, with the same message, so they are still `instanceof Error`.
  - The constructor keeps its three arguments; an optional fourth, `{ code, cause }`, sets the code and the cause (type `CeriosBuilderErrorOptions`).

- ff2fd01: Expose `setProperty(key, value)` on both auto builders. It is the method every generated setter calls, and it was hidden until now.

  Use it for a property that has no generated setter, such as a symbol-keyed property or one named like a `Prop` setter (`buildProp`), or for a key computed in a custom method:

  ```ts
  const entityId = Symbol("entityId");

  EntityBuilder.create().setProperty(entityId, "e-1").name("Alice").build(); // compiles
  ```

  It is typed like a generated setter: the value must match the property's type, and the property counts toward `build()`'s compile-time check. A class builder accepts the writable data properties only. When the key is a union of keys, nothing is counted as set. Runtime behaviour is that of the generated setters.

  Nothing changes for existing code: `setProperty` was already a reserved name, so no property had a setter with that name.

- ff2fd01: Symbol-keyed properties are now carried through wherever a builder copies data. Before, a value under a symbol key was silently dropped from nested values passed to a setter, from seed data, from `from()`, from `clone()` and from every build:

  ```ts
  const traceId = Symbol("traceId");

  const message = MessageBuilder.create()
  	.body("hello")
  	.meta({ [traceId]: "abc", source: "test" })
  	.build();

  message.meta[traceId]; // was undefined, is now "abc"
  ```

  This covers enumerable symbol keys, the ones object spread and `Object.assign` copy, on both auto builders. A class builder assigns a seeded symbol-keyed value to the instance when the class constructor does not take it over itself. `buildDeepFrozen()` and `buildDeepSealed()` reach a value under a symbol key as well.

  Symbol keys still get no generated setter. The builder forwards every symbol to itself so that `Symbol.iterator`, `Symbol.toPrimitive` and the like keep working, and cannot tell those apart from a symbol that is a property of the type being built. Set a top-level symbol-keyed property with `setProperty(key, value)`.

### Patch Changes

- ff2fd01: `BuilderWith<this>`, without keys, compiles in an instance method that sets every required property, on both auto builders. It never compiled, so the rename of 1.x's `ClassBuilderWith<this>` to `BuilderWith<this>` failed. Without keys, `BuilderWith` now means what `build()` checks; on a class builder it no longer demands a `readonly` field or a getter, which have no setter.
- ff2fd01: Fix copies losing the class of a value that extends a built-in, and filling the holes of an array.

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

- ff2fd01: Fix values of built-in types coming out of `build()` broken. The builder deep-copies the values it holds, and the copy only understood plain objects, arrays, class instances, `Date`, `RegExp`, `Map` and `Set`. Any other built-in was rebuilt as an empty object with the right prototype, which threw as soon as it was used:

  ```ts
  const upload = UploadBuilder.create()
  	.content(new Uint8Array([1, 2, 3]))
  	.source(new URL("https://example.com/file"))
  	.build();

  upload.content.length; // TypeError: ... called on incompatible receiver
  upload.source.href; // TypeError: Receiver must be an instance of class URL
  ```

  - Binary data (`Buffer`, every typed array, `DataView`, `ArrayBuffer`), `URL` and `URLSearchParams` are now copied into working, independent values.
  - An `Error` keeps its `message`, `stack` and `cause`. They were dropped before.
  - A value that cannot be copied is passed through as it is, so the builder and the built object share it: `Promise`, `WeakMap`, `WeakSet`, `WeakRef`, `SharedArrayBuffer`, `Blob`, `FormData`, `Headers`, `Request`, `Response`, `AbortController`, `AbortSignal`, `ReadableStream`, `WritableStream`.
  - `buildDeepFrozen()` and `buildDeepSealed()` leave typed arrays and `DataView`s as they are, because JavaScript refuses to freeze or seal them. They also leave the values that cannot be copied as they are: the caller still holds the same object, and some of them stop working when frozen (`controller.abort()` throws when its `AbortSignal` is frozen).

  This applies to every build variant, `clone()`, `from()` and `buildPartial()`, on both auto builders.

- ff2fd01: A class builder's seed data or `from()` input with an own `__proto__` key, as `JSON.parse` makes from untrusted input, throws `UNSAFE_PROPERTY_KEY`, like a setter for that key. The data was handed to the class's constructor, where `Object.assign(this, data)` re-parented the built instance: it was no longer an instance of the class and inherited the input's properties.
- ff2fd01: Close three gaps in the `construct` option of `CeriosClassAutoBuilder`:

  - The seed data, and `setProperty`, accept a value for a getter-only property, which `construct` receives with the rest: a value object that keeps its state in `#private` fields can be built. Without `construct` such a value still throws `READ_ONLY_ACCESSOR`, because it would be assigned to the instance.
  - A class with a `private` or `protected` constructor is accepted; `construct` calls the class's own factory.
  - A class passed as `construct` (`construct: Point`) throws `INVALID_OPTIONS` where the builder is declared, instead of a bare `TypeError` at the first build.

- ff2fd01: The README now explains how one custom method can call another without losing what the first one set. Give the method that gets called a generic `this` parameter: `withId<Self extends UserBuilder>(this: Self): BuilderWith<Self, "id", UserBuilder>`.
- ff2fd01: Code that uses the builders compiles with `declaration: true`, which project references and published libraries need. The base-builder function pattern (`AutoBuilderBase` / `ClassAutoBuilderBase` with `BuilderExtension`) failed with TS4058 and TS4020, because a declaration file had to spell out the builder's type-only members, which were keyed by symbols the package does not export. Those members now have string keys, `~target` and `~settable`, which show up at the end of a builder's completion list and do not exist at run time.
- ff2fd01: Fix `buildDeepFrozen()` and `buildDeepSealed()` skipping objects stored inside a `Map` or a `Set`. Those objects stayed fully mutable:

  ```ts
  const catalog = CatalogBuilder.create()
  	.byId(new Map([["a", { price: 1 }]]))
  	.buildDeepFrozen();

  Object.isFrozen(catalog.byId.get("a")); // was false, is now true
  ```

  The keys and values of a `Map` and the values of a `Set` are now frozen or sealed like every other nested object.

  `map.set()` and `set.add()` still work on a frozen `Map` or `Set`. JavaScript keeps their entries outside what `Object.freeze` covers, so the builder cannot change that.

- ff2fd01: Fix functions losing their call signature in `DeepReadonly<T>`, the return type of `buildDeepFrozen()`. Every function with at least one parameter was mapped like an object, so calling it on a deep-frozen result failed with `TS2349: This expression is not callable`:

  ```ts
  const config = ConfigBuilder.createComplete().buildDeepFrozen();

  config.format(" x "); // callback property
  config.lookup.get("a"); // method of a Map property
  person.greet("Hello"); // method of a class built with CeriosClassAutoBuilder
  ```

  All of these compile now. Functions without parameters already worked. Nothing changes at runtime.

- ff2fd01: Document a behaviour that is by design but was written down nowhere, and pin it with a test. No code change.

  - A class builder reads a target constructor whose `length` is 0 as taking no data, and assigns every value after construction. That includes a parameter with a default (`data: Partial<T> = {}`), a rest parameter and a subclass without a constructor of its own, so what such a constructor derived from the data is replaced by the raw value. Declare the parameter without a default (`data?: Partial<T>`), and give such a subclass a constructor that declares it and passes it on. A field whose initializer differs on every construction keeps its value unless the constructor stores the builder's value as it is (`this.id = data?.id ?? crypto.randomUUID()`).

  MIGRATION.md's "Behavioral notes" now mention numeric keys, builders keeping their own copy of what they are given, `addInstanceValidator()`, and how a class constructor's data is used.

- ff2fd01: Document five limitations in the README that were only discoverable by running into them: a union type as the target, validators on a class builder receiving plain values instead of an instance, a property literally named `<builder member>Prop`, a class field with a default value still having to be set, and classes with `#private` state needing `builderClone`. Each entry says what happens and how to work with it. No code change.
- ff2fd01: Fix a property whose own name contains a dot, such as `"odata.type"`, not working as a required field. The runtime check split every required field on `.` and looked for a nested object, so such a property was reported missing even when it was set, and `clearOptionalProperties()` dropped it:

  ```ts
  class EntityBuilder extends CeriosAutoBuilder<Entity>() {
  	constructor(data?: Partial<Entity>) {
  		super(data, { requiredFields: { "odata.type": true, id: true } });
  	}
  }

  new EntityBuilder()["odata.type"]("#Entity").id("1").build();
  // was: CeriosBuilderError: Missing required fields: odata.type
  ```

  A required field now refers to the property with that exact name when the builder holds one, and is read as a nested path otherwise. Nested paths such as `"address.city"` work as before. This applies to the constructor options and `setRequiredFields()`, on both auto builders.

- ff2fd01: `CeriosClassAutoBuilder(Box)` with a generic class (`class Box<T>`) whose constructor takes data mentioning `T` is now a compile error, and the message says to pass the class type: `CeriosClassAutoBuilder<Box<number>>(Box)`. Before, TypeScript inferred the class type as `object`, and the builder silently had no setters.
- ff2fd01: Fix builders sharing references with the values they are given. A builder kept a reference to every value passed to it, so changing that value afterwards changed what the builder built:

  ```ts
  const tags = ["a"];
  const builder = UserBuilder.create().name("Alice").tags(tags);
  tags.push("b");

  builder.build().tags; // was ["a", "b"], is now ["a"]
  ```

  A builder now takes its own copy of:

  - a value passed to a setter,
  - the seed object passed to an auto builder's constructor, as `from()` already did,
  - the object handed to a validator, so a validator that changes its argument (sorting an array in place is enough) no longer changes the builder.

  What this changes for existing code: changing an object after handing it to a builder no longer reaches the builder. Two properties set to the same object are built as two equal objects, no longer as one shared object. Each setter call makes one extra deep copy of its value.

- ff2fd01: Inputs that failed with a bare `TypeError`, far from the mistake, now throw a `CeriosBuilderError` where the mistake is made:

  - A value for a getter-only accessor under a symbol key throws `READ_ONLY_ACCESSOR`, like one under a string key, instead of failing at build.
  - A validator that is not a function throws `INVALID_OPTIONS` when it is passed to the constructor, `addValidator()` or `addInstanceValidator()`, instead of at the first build.
  - `CeriosClassAutoBuilder(undefined)` throws `INVALID_OPTIONS`, naming a circular import as the likely cause. Any other value that is not a class is rejected too.
  - `CeriosClassAutoBuilder` options that are not a plain object (`new Map()`) throw `INVALID_OPTIONS`.

- ff2fd01: MIGRATION.md now lists every change in 2.0: an upgrade checklist, the breaking changes split into those TypeScript reports and those that only show at run time, the other behaviour changes you might notice, and what is new. The README's "Upgrading from 1.x" follows the same split.
- ff2fd01: Fix properties with a numeric key getting no setter. The generated setters only covered string keys, while `build()` still demanded the numeric ones, so a type with a required numeric key could never pass the compile-time check through setters:

  ```ts
  interface Counts {
  	[Priority.Low]: number;
  	[Priority.High]: number;
  }

  CountsBuilder.create()[Priority.Low](1)[Priority.High](2).build(); // now compiles
  ```

  A numeric key gets a setter under its own name, reached with bracket access like any key that is not a valid identifier. The setter already existed at runtime; only the type was missing. This applies to `CeriosAutoBuilder` and `CeriosClassAutoBuilder`.

- ff2fd01: Fix the record form of `requiredFields` forcing a required property that allows `null` into the list. A listed field counts `null` as missing at runtime, so a property such as `middleName: string | null` had to be listed and could then never be built with its legitimate `null` value:

  ```ts
  // before: leaving out `middleName` was a compile error
  super(data, { requiredFields: { id: true, middleName: true } });

  PersonBuilder.create().id("1").middleName(null).build();
  // CeriosBuilderError: Missing required fields: middleName
  ```

  In `RequiredFieldsRecord<T>`, a required property whose type allows `null` is now optional. Leave it out to accept `null`, or list it to reject `null`. Every other required property must still be listed, so the record keeps failing to compile when a required property is added to the type. Records that list every required property keep compiling. A key given the value `undefined` (`{ id: true, middleName: strict ? true : undefined }`) counts as left out.

- ff2fd01: An entry of the record form of `requiredFields` that may be left out can be given the value `undefined` under `exactOptionalPropertyTypes` too, as in the README's `middleName: strict ? true : undefined`. The runtime already treated `undefined` as leaving it out.

## 1.8.0

### Minor Changes

- 84cb7b5: `BuilderWith` and `ClassBuilderWith` take an optional third type argument, the builder class, so property names autocomplete in instance methods:

  ```typescript
  inRotterdam(): BuilderWith<this, "city", AddressBuilder> {
  	return this.city("Rotterdam");
  }
  ```

  `this` keeps everything set earlier in the chain. The builder class is where the property names are looked up, and is the class `this` must extend. `BuilderWith<this, "city">` describes exactly the same type and keeps working, but editors cannot list property names for the generic `this`, so it offers no suggestions inside the quotes. An existing two-argument method only needs the class appended. The third argument defaults to the first, so existing uses are unaffected.

  Inside a string literal, VS Code only suggests on the opening quote or Ctrl+Space by default. Set `"editor.quickSuggestions": { "strings": "on" }` to get suggestions while typing.

- 84cb7b5: Calling `build()` (or `buildFrozen()`, `buildSealed()`, and the other compile-time-checked variants) before every required property is set now gives a short compile error that names the missing properties:

  ```text
  The 'this' context of type 'InternalBuilderStep<UserBuilder, User, "id">' is not assignable to method's 'this' of type 'MissingRequiredProperties<"name" | "role">'.
  ```

  Previously the error was a four-line chain that printed the builder's full brand type up to three times before reaching the missing names. The build variants now infer the receiver type and check it against the required brand themselves. When the check fails, the `this` type they demand is `MissingRequiredProperties<...>`, which no builder can satisfy, so the error stops there instead of elaborating on the builder type. This applies to the auto builders and to the deprecated `CeriosBuilder` / `CeriosClassBuilder`.

  Nothing that compiled before stops compiling. That includes calling `build()` on `this` inside a builder's own method after setting every required property, generic helpers that accept a fully branded builder, overriding `build()` in a subclass, and `ReturnType<UserBuilder["build"]>`. `BuildGate` / `ClassBuildGate` are still exported and still describe the same condition. They are now deprecated in favour of `BuilderWith<YourBuilder>` / `ClassBuilderWith<YourBuilder>`. The new `MissingRequiredProperties` type is exported too.

- 84cb7b5: Deprecate the helper types that the auto builders and `BuilderWith` made redundant. They are still exported and still work. Each `@deprecated` tag names its replacement, and MIGRATION.md has a before/after table:

  | Deprecated                                 | Replacement                                                             |
  | ------------------------------------------ | ----------------------------------------------------------------------- |
  | `BuilderStep` / `ClassBuilderStep`         | `BuilderWith<this, "key", YourBuilder>` / `ClassBuilderWith`            |
  | `BuilderPreset` / `ClassBuilderPreset`     | `BuilderWith<YourBuilder, "key">` / `ClassBuilderWith`                  |
  | `BuilderComposer` / `ClassBuilderComposer` | `BuilderComposerFromFactory` / `ClassBuilderComposerFromFactory`        |
  | `BuildGate` / `ClassBuildGate`             | `BuilderWith<YourBuilder>` / `ClassBuilderWith<YourBuilder>`            |
  | `RequiredFieldsTemplate`                   | `RequiredFieldsRecord<T>`, or `ReadonlyArray<Path<T>>` for nested paths |

  The generated setters used to be declared with `BuilderStep`. They now return the new `InternalBuilderStep` / `InternalClassBuilderStep`, which are exported, so hovers and the too-early `build()` error no longer name a deprecated type:

  ```text
  The 'this' context of type 'InternalBuilderStep<UserBuilder, User, "id">' is not assignable to method's 'this' of type 'MissingRequiredProperties<"name" | "role">'.
  ```

  It is the same type under a new name. You never need to write it yourself: annotate your own methods with `BuilderWith`. Nothing that compiled before stops compiling, and nothing changes at runtime. Only a project whose lint rule reports deprecated APIs will see a warning where it names one of these types.

- 84cb7b5: Add `removeRequiredProperty(key)`, the counterpart of `removeOptionalProperty(key)`, on the auto builders and the deprecated builders. It accepts only required keys (and `removeOptionalProperty` only optional ones), and returns a new builder without that property. The main use is building an invalid object for a negative test:

  ```typescript
  const withoutName = UserBuilder.from(validUser).removeRequiredProperty("name").buildUnsafe();
  ```

  The returned builder can no longer use the compile-time-checked build variants: `build()` reports `MissingRequiredProperties<"name">`. Use `buildUnsafe()` or `buildPartial()` for the incomplete object, while `buildWithoutCompileTimeValidation()` still runs the runtime checks. Setting the property again on that same builder does not lift the restriction, because the compile-time tracking cannot forget a removal. Builders are immutable, so build from the builder you had before the removal instead. The marker type it adds, `RemovedRequiredProperties`, is exported.

  `removeRequiredProperty` is now a reserved builder name: a property literally named `removeRequiredProperty` is set with `removeRequiredPropertyProp`, like every other property named after a builder member.

- 84cb7b5: Auto-builder setters are now linked to the property they set. Ctrl+Click (Go to Definition) on `builder.city(...)` opens `city` in your type or class instead of the library's internal mapped type. Hovering a setter shows the property's own documentation comment, and renaming the property also renames the setter calls.

  TypeScript only links a mapped member to its source property when the mapped type iterates `keyof` the source and its `as` clause filters keys rather than renaming them. The setters used to be generated from `keyof T & string` with an `as` clause that renamed reserved keys to `${key}Prop`, which broke both conditions. They are now generated by two maps: one that keeps every ordinary property under its own name, which is linked, and one for the rare reserved names, which keep their `Prop` suffix and are not linked. The setter names, parameter types and union-target behaviour are unchanged. The change also roughly halves the number of type instantiations when compiling the package's own test suite.

## 1.7.1

### Patch Changes

- 2d2c4b0: Fix `build()` silently dropping values set through a class builder when the target class uses field initializers, e.g. `class ResponseEnvelope { resultSet = new ResultSet(); }` returning a fresh empty `ResultSet` instead of the one passed to `.resultSet(...)`. After `new ctor(data)` the builder decided whether the constructor had consumed the data by looking for any key left `undefined`, then assigned either every key or none. A field initializer leaves nothing `undefined`, so a class that never reads `data` at all looked exactly like one that had already assigned it - and the same all-or-nothing flag overwrote deliberately normalised values whenever one unrelated key happened to be unset. The decision is now made per key: a value the constructor stored verbatim is left alone, a value it derived from the data is kept, and a key still holding its field initializer default is assigned. Classes whose constructor takes no data parameter skip the check entirely, and one whose constructor cannot be called without arguments falls back to assigning rather than dropping the value. Note that the built value remains a deep clone of what was handed to the builder, so it compares equal to it but is not the same object.
- 6fc9486: Fix `BuilderWith<this, K1 | K2>` / `ClassBuilderWith<this, K1 | K2>` failing to compile inside an instance method that chains two or more generated setters off `this`, e.g. `setLabelWithCode(label): ClassBuilderWith<this, "label" | "code"> { return this.label(label).code(...); }`. Chaining setters accumulates the brand as an intersection of single-key brands, but the declared multi-key type computed one merged `Pick` over the whole key union - a shape TypeScript can't always prove assignable to the chained one when `this` is still a polymorphic type parameter, even though the two are equivalent for concrete types. `BuilderWith`/`ClassBuilderWith` now compute the same per-key-intersected brand the chain actually produces.

## 1.7.0

### Minor Changes

- 2536e84: Add `CeriosAutoBuilder<T>()` and `CeriosClassAutoBuilder(Class)` base-class factories that give a subclass an automatic bare-name setter for every property — no more hand-written `setProperty` wrappers. Custom logic stays as ordinary class methods (their return type can be inferred), and mixes freely with the auto setters while keeping the existing compile-time required-property tracking: calling `build()` before all required properties are set is a compiler error. Reserved names (e.g. a `build` property) get a `Prop`-suffixed setter, non-identifier keys are set via bracket access, and the full build-variant/validation/`clone`/`from` API is inherited unchanged.

  Adds nested-builder composition to both auto builders. `BuilderComposerFromFactory` and `ClassBuilderComposerFromFactory` now accept factories from `CeriosAutoBuilder` / `CeriosClassAutoBuilder` subclasses, not just hand-written ones, so a custom method can take a callback, hand it a preconfigured child builder, and store the result — with the callback refusing to compile unless it returns a fully-set child builder of the right type. Previously these types resolved to `never` for auto builders, because an auto builder's declared instance type is structural and is not assignable to the nominal `CeriosBuilder`/`CeriosClassBuilder`.

  Adds `BuilderWith<Builder, Keys>` and `ClassBuilderWith<Builder, Keys>` for writing explicit return types, which matters if your lint rules require them. The built type is derived from the builder, so these take two arguments instead of the three needed by `BuilderStep`/`BuilderPreset`: `static createWithDefaults(): BuilderWith<AddressBuilder, "country">` and `inRotterdam(): BuilderWith<this, "city">`. They work for hand-written builders too. Use `this` (not the class name) in instance methods so previously set keys are preserved, and name root keys only — setting a nested value brands its root property.

  Both factories now expose one identical constructor shape, `new Builder(data, { requiredFields, validators })`. Naming the options removes a trap: the two base builders take those two arguments in opposite positional order, and the class auto builder previously had no supported way to pass either through `super()` at all. `requiredFields` additionally accepts an exhaustive record (`{ id: true, name: true }`) that the compiler forces you to keep complete — the array form is checked for validity but not completeness, so adding a required property to your type would otherwise leave runtime validation silently behind.

  The auto-builder API deliberately exposes **only** the generated root setters: `setProperty`, `setProperties`, `setNestedProperty`, and `addToArrayProperty` are not part of it. Finer-grained updates (nested values, appending to arrays) belong in a distinctly-named custom method that delegates to a root setter, or in a director that composes multiple builders — see the Director pattern section in the README.

  Fixes a class of silent state corruption in both auto builders. The proxy treated any name reachable on the prototype chain as a real member, but only 22 names were declared reserved, so a modelled property named `setProperty`, `createBuilder`, `hasOwnProperty` (and about a dozen others) type-checked as a bare setter and then invoked the real method instead — `builder.createBuilder("x")` replaced the entire builder state with the string `"x"`. All such names now route through the `*Prop` suffix like any other reserved name, and a test walks both prototype chains to fail the build if a member is ever added without being reserved.

  Copy-on-write no longer runs the subclass constructor. Every setter re-creates the builder, which previously meant calling `new this.constructor(...)` with an internal argument shape that a user-written `constructor(data?)` cannot receive — silently dropping validators and required fields on the class side, and reverting `setRequiredFields()` on the object side.

  Also fixes `DataPropertiesOnly` in the class builders so methods **with parameters** are correctly excluded from the compile-time required-property check (previously only zero-argument methods were stripped under `strictFunctionTypes`, which could make a class with a parameterized method impossible to `build()`).

  Copy-on-write carries a subclass's own instance fields across. Because it bypasses the subclass constructor, a field like `private cache = new Map()` was dropped on the first setter call — and since the name was then absent from the proxy target, the proxy handed back an auto-setter _function_ for it, so `this.cache.set(...)` failed with a `TypeError` naming `.set`. Truthiness checks silently took the wrong branch.

  Passing a bare required-fields record positionally — `new B({}, { name: true })` instead of `new B({}, { requiredFields: { name: true } })` — now throws. It structurally matches the options object, so it was previously accepted and silently produced a builder with **zero** required fields, meaning runtime validation passed for every incomplete object.

  `__proto__` is no longer a reserved builder name, so no `__proto__Prop` setter is generated. That setter mapped straight back to the real `__proto__` key; on the class builder the resulting assignment re-parented the built instance, which silently stopped being an instance of its own class and lost every method.

  `CeriosClassAutoBuilder(Person)` returns one memoised runtime class per target class — it previously minted a new class on every call — so `instanceof` holds across separate factory calls. The deprecated `requiredDataProperties` static is no longer part of the returned constructor type — with the runtime class now shared, writing it there would have been visible to every other consumer of that class. Declaring the static on your own subclass is unaffected.

  **Changes affecting existing (non-auto) builders:**

  - `buildFrozen()` and `buildSealed()` no longer freeze and return the builder's own internal state. They returned `this._actual` directly, so two calls yielded the same object, mutating a nested field of the result mutated the builder, and a `buildSealed()` after a `buildFrozen()` came back frozen rather than sealed. The deep variants were already correct.
  - `CeriosClassBuilder` no longer aliases its internal state into the instance it builds. Mutating a built instance's nested object changed the builder, and `buildDeepFrozen()` froze the builder's own state permanently, so every later build from it silently dropped writes.
  - Deep clone preserves prototypes, so a nested class instance stays an instance of its class instead of being flattened to a plain object and losing its methods.
  - `setProperty`, `setProperties`, and `addToArrayProperty` reject `__proto__` as a key. `setNestedProperty` already rejected it inside a path; a plain key was unguarded. `constructor` and `prototype` remain settable as ordinary keys — only path traversal through them is blocked.
  - `CeriosBuilder.from()` returns a branded, immediately buildable builder, matching the auto builders. Seeding from a complete object no longer forces a `buildUnsafe()` fallback. Note it requires the subclass to declare a public constructor.
  - `setNestedProperty` no longer re-clones each intermediate level of the path, which made its cost O(depth x size) on state that was already freshly cloned.

  - Deep clone now preserves `Date`, `Map`, `Set`, and `RegExp` (each previously cloned to `{}`, so a `Date` in seed data was silently destroyed) and handles circular references (which previously threw `RangeError: Maximum call stack size exceeded` from `from()`, `clone()`, and `buildDeepFrozen()`). One implementation replaces five near-identical private copies; `deepFreeze`/`deepSeal` likewise collapse from four copies to one, and are cycle-safe.
  - Build variants no longer hand out the builder's live internal state. `build()` and `buildUnsafe()` returned `this._actual` by reference, so mutating the result mutated the builder and everything built from it afterwards; `buildFrozen()` called `Object.freeze` on the builder's own state. `buildPartial()` is now a deep copy, which is what its documentation already claimed.
  - `setNestedProperty()` rejects paths containing `__proto__`, `constructor`, or `prototype` instead of writing through a prototype and silently swallowing the value.
  - Validation errors are now `CeriosBuilderError`, an `Error` subclass carrying `missingFields` and `validationErrors` arrays so callers can stop string-matching. Existing message text is unchanged apart from the two items below.
  - A validator returning `false` is now identified by index and function name. Three failing validators previously produced `"Validation failed: Validation failed; Validation failed; Validation failed"`, with no way to tell which failed. A validator returning `undefined` — easy to write by forgetting a `return` — was treated as a **pass** and is now an error, as is an empty-string return.
  - The "Please set these fields before calling build." advice now names the variant actually called, so `buildDeepSealed()` no longer points at `build()`.

  - `CeriosClassBuilder.clearOptionalProperties()` now preserves the root object of a nested required path. A required path like `"address.city"` was matched as a single literal key, found nothing, and discarded `address` entirely — destroying the data the call was meant to keep. `CeriosBuilder` already handled this correctly; both now share one implementation.
  - `CeriosBuilder.buildPartial()` returns a copy instead of the live internal state, so callers can no longer mutate a builder through it. This matches `CeriosClassBuilder.buildPartial()`.
  - `CeriosBuilder.setRequiredFields()` is now copy-on-write and returns a new builder rather than mutating and returning `this`. This matches `CeriosClassBuilder.setRequiredFields()` and every other method on both classes. Fluent chains are unaffected; only code holding the pre-call reference and expecting it to have changed will see a difference.

- 2536e84: Add first-class support for base types and base classes to both auto builders.

  Building a derived target already worked — setters are generated from `keyof T`, which includes inherited members, and `CeriosClassAutoBuilder` runs the real constructor chain — and is now covered by tests for inherited data properties, `instanceof` both classes, inherited methods, required fields on inherited properties, `from()`, and compile-time gating.

  What was missing is the deprecated builders' shared base builder (`abstract class BaseXBuilder<T extends Base> extends CeriosBuilder<T>`), whose literal port is illegal TypeScript for a factory-based auto builder. Its replacement is the **base-builder function**: shared custom methods are written once in a function constrained on the new `AutoBuilderBase<TBase>` (`ClassAutoBuilderBase<TBase>` for classes, where TBase may be abstract) and applied on top of each concrete auto builder, returned as the new `BuilderExtension<TBuilder, TShared>` so the derived builder keeps its full setter set, statics, and per-builder required fields. Setter calls inside shared methods brand the derived builder's compile-time build gate like any direct setter call.

  See the README section "Base Types and Shared Builder Logic" and MIGRATION.md section 7 ("Generic base builder classes → base-builder functions").

- 2536e84: **Deprecate `CeriosBuilder` and `CeriosClassBuilder`.** Both hand-written builder base classes are deprecated and will be **removed in the next major version**. Migrate to `CeriosAutoBuilder<T>()` / `CeriosClassAutoBuilder(Class)`, which generate every setter automatically with the same compile-time required-property tracking — see MIGRATION.md for a per-feature before/after guide. The `setNestedProperty` dot-path feature is intentionally not carried over: compose nested objects with a director that coordinates multiple builders (or with nested-builder callbacks via `BuilderComposerFromFactory`) instead.

  **An all-optional type can now `build()` immediately.** The compile-time gate on `build()` and the other validated build variants dissolves when the target type has no required properties, so a builder for an all-optional type no longer needs a throwaway setter call (or a `buildUnsafe()` fallback) before building. This applies to all four builder base classes and is exposed as the `BuildGate` / `ClassBuildGate` types.

- 446bf56: Expose more of the build/state API to shared methods in base-builder functions.

  The `AutoBuilderBase<TBase>` / `ClassAutoBuilderBase<TBase>` views previously exposed only the generated setters and `buildPartial()`, so shared methods could not fork, validate, or build on `this`. The views now also expose every brand-free member whose type is covariant in the base type: `buildUnsafe()`, `buildWithoutCompileTimeValidation()`, `clone()`, and `addValidator()`. The compile-gated build variants still require the derived builder's brand and stay derived-only.

  To make this sound, `clone` and `addValidator` on the public `CommonAutoBuilderApi` are now declared in the same generic-`Self` shape the generated setters use (`clone<Self>(this: Self): Self` instead of `clone(): this`). Call sites behave identically — `Self` infers to the receiver.

  Also documented and locked with tests: a shared method that sets a base-optional property a derived type strengthens to required counts toward the derived build gate **when annotated** with `BuilderWith<this, K>` / `ClassBuilderWith<this, K>` — the annotation re-resolves the brand against the concrete builder's target at the call site. With an inferred return type the brand stays the base-optional flavor and does not satisfy the strengthened gate.

### Patch Changes

- 446bf56: Fix getter-only class accessors breaking the class builders.

  A getter-only accessor (`get displayName() { ... }`) is structurally indistinguishable from a data property, so `CeriosClassAutoBuilder` generated a setter for it and the build step later ran into `TypeError: Cannot set property displayName ... which has only a getter` — a confusing failure far from the misuse. Worse, the compile-time build gate _demanded_ the accessor be set, making such classes unbuildable through `build()`.

  Now:

  - `CeriosClassAutoBuilder` generates setters for **writable public data properties only**. Methods, getter-only accessors, and `readonly` fields get no setter and don't count toward the build gate — a class owns its `readonly` fields through its own constructor, so seed them with `new Builder({ id: "1" })` or `Builder.from(instance)`. This makes setting a getter-only accessor a **compile error**, on top of the runtime guard below. Accessors with both a getter and a setter are writable and get a setter as normal; a derived class that redeclares an inherited getter-only accessor as a getter/setter pair is writable again.
  - A runtime guard throws a `CeriosBuilderError` naming the accessor and the class when a getter-only accessor is written through any path that erases the `readonly` type — untyped/`any` access, `setProperty`/`setProperties`, a `setNestedProperty` root, `addToArrayProperty`, or constructor seed data — replacing the former `TypeError: Cannot set property ... which has only a getter` at build time. This guard also covers the deprecated `CeriosClassBuilder`.
  - `ClassBuildGate` only demands **writable** required data properties, so classes with getter-only accessors or `readonly` fields are buildable through `build()`; enforce a genuinely required `readonly` field with runtime `requiredFields`.
  - The post-construction assignment inside build skips non-writable keys instead of tripping over them.
  - New `WritableKeys<T>` helper type exported.

  Note: `CeriosAutoBuilder` (plain object types) deliberately keeps setters for `readonly` properties — an interface has no constructor, so the builder is the only construction path, and the built object stays `readonly`-typed.

  Also documents and locks with tests the previously unspecified edge cases: symbol-keyed properties are outside the builder's model (no setter, dropped by state snapshots), private/protected class members get no setters, and builder subclass fields are carried by reference across copy-on-write forks.

- 2536e84: The published package now ships explicit dual CJS/ESM artifacts with per-condition type declarations. The build tool moved from tsup to tsdown, and the dist filenames changed: `dist/index.js` → `dist/index.cjs`, `dist/index.d.ts` → `dist/index.d.cts`, with `dist/index.d.mts` added alongside `dist/index.mjs`. The `exports` map now declares a `types` condition per branch (`.d.mts` for `import`, `.d.cts` for `require`/`default`), so TypeScript resolves the matching declaration format under every module resolution mode; the layout is validated with `@arethetypeswrong/cli` in CI. Importing the package entry point (`import`/`require` of `@cerios/cerios-builder`) is unaffected — only code deep-importing dist filenames directly would notice.

## 1.6.0

### Minor Changes

- b2d8ebd: Add custom validation and optional-property management capabilities to both `CeriosBuilder` and `CeriosClassBuilder`.
  - Add `addValidator()` support with validator execution on validated build paths and custom error messages.
  - Add optional property utilities: `removeOptionalProperty()` and `clearOptionalProperties()`.
  - Add/improve cloning and object-instance factory flows (`clone()` / `from(...)`) with immutability-focused behavior.
  - Export additional public types (`ClassPath`, `OptionalKeys`) for stronger typing in class/nested path use cases.
  - Expand documentation and test coverage for validators, property removal, cloning, nested properties, and class-builder array operations.

### Patch Changes

- 7cc1e85: Deprecate static required-field templates in favor of constructor- and instance-level required field configuration.

  - Deprecate `CeriosBuilder.requiredTemplate` and recommend `super(data, requiredFields)` or `setRequiredFields()`.
  - Deprecate `CeriosClassBuilder.requiredDataProperties` and recommend constructor-provided required fields or `setRequiredFields()`.
  - Add support for passing required fields as a readonly array into `CeriosClassBuilder` constructor (while keeping `Set<string>` compatibility).
  - Update `CeriosClassBuilder.clearOptionalProperties()` to use the combined required-field template (static defaults + instance-level fields), so constructor/runtime required fields are now honored.
  - Add tests covering constructor-defined required fields for optional-property clearing in both builder variants.

- 7cc1e85: Improve fluent method return typing ergonomics for both object and class builders.

  - Add and use a unified `BuilderStep` helper for `CeriosBuilder` custom methods, including nested path setters.
  - Add and export `BuilderPreset`, `BuilderComposer`, and `BuilderComposerFromFactory` for cleaner object-builder factory/callback typing.
  - Add and export `ClassBuilderStep` for `CeriosClassBuilder` custom methods with support for direct keys and nested paths.
  - Add and export `ClassBuilderPreset`, `ClassBuilderComposer`, and `ClassBuilderComposerFromFactory` for cleaner class-builder factory/callback typing.
  - Align internal builder method return types with the new helper types for consistency.
  - Deprecate direct consumer usage of `CeriosBrand` and `CeriosClassBrand` (kept exported for backward compatibility).
  - Deprecate direct consumer usage of `BuilderType` (kept exported for backward compatibility).
  - Update README examples to document modern helper-based typing patterns for both builder styles.

- cb8b70b: Improve type ergonomics for shared generic builder base classes and reduce deprecated-brand usage internally.
  - Improve `CeriosClassBuilder` type inference for fluent methods in generic base builders so key suggestions and chaining work more reliably without repetitive casts.
  - Expand `ClassBuilderStep` key support while continuing to track data-only fields in the branded type state.
  - Introduce internal non-deprecated branding (`InternalClassBrand`, `InternalBuilderBrand`) and switch internal type plumbing to use these aliases.
  - Keep `CeriosBrand` and `CeriosClassBrand` exported as backward-compatible deprecated aliases.
  - Add coverage and README examples for shared POST/PATCH builder patterns across both object and class builders.

## 1.5.0

### Minor Changes

- 33431d9: introduces a new experimental builder for TypeScript classes, refactors some core types for better modularity, and improves the organization of test files. The most significant change is the addition of CeriosClassBuilder, enabling type-safe, fluent building of actual class instances (not just plain objects), with support for decorators, methods, and prototype chains. Additionally, the codebase now separates utility types into their own module, and test files are reorganized for clarity and maintainability.

## 1.4.1

### Patch Changes

- 845e5a7: extra helper BuilderType for simplified builder type extraction

## 1.4.0

### Minor Changes

- d6735eb: added building immutable objects

## 1.3.0

### Minor Changes

- e132d60: build() now does runtime and compile time validation. So is now the same as buildSafe which is deprecated now. Also added new build methods to have more control.

## 1.2.1

### Patch Changes

- 68e726e: Bugfix for couldn't set nested optional properties

## 1.2.0

### Minor Changes

- 7aaa781: Added support for runtime deeply nested properties validation. Typescript performance updates

## 1.1.0

### Minor Changes

- 28915ff: Added new functionality to add multiple props at once, ability to add an item to an array property and added examples to the readme for defaults behaviour
