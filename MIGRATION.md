# Migrating to 2.0

2.0 removes everything 1.x deprecated, fixes a number of bugs, and adds the features listed under [New in 2.0](#new-in-20). This page lists every change you might notice:

- [Before you upgrade](#before-you-upgrade): what 2.0 needs, and a checklist.
- [Breaking changes](#breaking-changes): every change that can make code written for 1.x stop compiling or behave differently. [The first group](#reported-by-typescript) is reported by the compiler; [the second](#noticed-only-at-run-time) shows only when the code runs, so search for it.
- [Other behaviour changes you might notice](#other-behaviour-changes-you-might-notice): fixes that change a result you can observe, without breaking code that used the builders as documented.
- [New in 2.0](#new-in-20): additions. Nothing to do unless you want them.
- [Migrating from the hand-written builders](#migrating-from-the-hand-written-builders): a before/after for each feature of `CeriosBuilder` and `CeriosClassBuilder`, which 2.0 no longer exports.

## Before you upgrade

2.0 needs **Node.js 20 or later** and **TypeScript 5.4 or later**.

1. Upgrade the package and run the compiler. Fix what it reports with the items under [Reported by TypeScript](#reported-by-typescript).
2. Search for what the compiler cannot see. Each search belongs to an item under [Noticed only at run time](#noticed-only-at-run-time):
   - `grep -rnE "static[[:space:]]+((override|readonly)[[:space:]]+)*(requiredTemplate|requiredDataProperties)" src` (item 9)
   - `grep -rn "clearOptionalProperties" src`: each of these builders needs runtime `requiredFields` (item 13)
   - `catch` blocks around a build that test for the error a validator throws, such as `TypeError` (item 12)
   - `grep -rnE "\._actual|\._requiredFields|\._validators|\._classConstructor" src`: reads of a builder's 1.x internal fields (item 16)
3. Run your tests. A builder passed to `JSON.stringify` (item 14), a class builder's required field that the class now supplies (item 15) and two builders compared with each other (item 18) show up there.

## Breaking changes

### Reported by TypeScript

These make code written for 1.x fail to compile, with an error at the place to change.

1. **`CeriosBuilder` and `CeriosClassBuilder` are no longer exported.** Extend the auto builder factories instead ([sections 1–7](#1-basic-builder-drop-the-setter-wrappers)):

   | Removed                                 | Replacement                                 |
   | --------------------------------------- | ------------------------------------------- |
   | `class B extends CeriosBuilder<T>`      | `class B extends CeriosAutoBuilder<T>()`    |
   | `class B extends CeriosClassBuilder<T>` | `class B extends CeriosClassAutoBuilder(T)` |

   With them go `setProperties`, `setNestedProperty`, `addToArrayProperty`, `getRequiredTemplate` and `CeriosClassBuilder.from(Class, instance)`. A property with one of the first four names now gets a setter under its own name, where 1.x generated `setPropertiesProp` and so on.

2. **The helper types that served the hand-written builders are removed:** `BuilderStep`, `BuilderPreset`, `BuilderComposer`, `BuildGate`, `RequiredFieldsTemplate`, `CeriosBrand`, `BuilderType`, their `Class` variants and `InternalBuilderStep` / `InternalClassBuilderStep`. [Section 10](#10-removed-helper-types) names the replacement for each one.
3. **TypeScript 5.4 or later is required.** The type declarations use `NoInfer`, which TypeScript 5.4 added: 5.3 and older report `TS2304: Cannot find name 'NoInfer'` in the package's declaration file. With `skipLibCheck` that error is hidden, but the base-builder function pattern (`AutoBuilderBase` / `BuilderExtension`) does not compile and the `construct` option's parameter is untyped. CI type-checks every release with TypeScript 5.4, 6 and 7.
4. **A class builder's validator is typed without the class's methods.** An `addValidator()` validator, and one in the constructor's `validators` option, runs before the class is instantiated and receives the collected values. Its parameter is now `Partial<DataPropertiesOnly<Person>>` instead of `Partial<Person>`, so a validator that calls a method of the class no longer compiles. It never had the method at runtime: move the check to `addInstanceValidator()`, which receives the instance. A validator written as a function with a `Partial<Person>` parameter still compiles.
5. **Properties named like the builder's 1.x internal members get setters under their own names.** In 1.x the builder's internal fields and helpers were ordinary members at runtime, so their names were reserved and a property with one of them got a `Prop`-suffixed setter. A 2.0 builder has no internal members, so `snapshot` is set with `snapshot()` instead of `snapshotProp()`, and the same for `instantiate`, `createBuilder`, `instantiateBuilder`, `getClassConstructor`, `validateRequiredFields`, `runValidators`, `assertValid`, `_actual`, `_requiredFields`, `_validators` and `_classConstructor`. TypeScript reports every `<name>Prop()` call that no longer exists; rename it.
6. **`asymmetricMatch` and `addInstanceValidator` are reserved names.** A property named `asymmetricMatch` (the name Jest, Playwright and Jasmine use to recognise a matcher) or `addInstanceValidator` (a new class-builder method) is now set with `asymmetricMatchProp()` / `addInstanceValidatorProp()`, like a property named after any other builder member.
7. **Required-field paths stop earlier.** `Path<T>` and `ClassPath<T>`, the types of the array form of `requiredFields` and of `setRequiredFields()`, no longer continue into a built-in value (`Date`, `RegExp`, `Map`, `Set`, `WeakMap`, `WeakSet`, `Promise`, `ArrayBuffer`, `DataView`, typed arrays) or a function, nor back into a type they already passed through, nor deeper than 12 levels. A path such as `"createdAt.getTime"` compiled in 1.x and does not now; it never named a property the builder could check. A path into a read-only array or tuple names its elements only: `"lines.0"` and `"lines.0.sku"` compile, where 1.x rejected `"lines.0"`, and `"lines.map"` or `"lines.length"` no longer do. In exchange a self-referencing type (`interface Category { parent?: Category }`) compiles, where 1.x failed with `TS2589`.
8. **The `Class` variants of the helper types are removed.** `BuilderWith` and the other helper types work on class builders, so there is one set. Rename, keeping the type arguments as they are:

   | Removed                              | Use                             |
   | ------------------------------------ | ------------------------------- |
   | `ClassBuilderWith<B, S, KeysFrom>`   | `BuilderWith<B, S, KeysFrom>`   |
   | `ClassBuilderComposerFromFactory<F>` | `BuilderComposerFromFactory<F>` |
   | `InternalClassBrand<T>`              | `InternalBuilderBrand<T>`       |

   A find-and-replace of `ClassBuilderWith` with `BuilderWith` and of `ClassBuilderComposerFromFactory` with `BuilderComposerFromFactory` does it; check the import afterwards, which may now name `BuilderWith` twice. Hovers and build errors name a class builder's setter result `BuilderWithProperty<PersonBuilder, Person, "name">`. Code that looked inside the brand is affected too: the `__classBuilderBrand` property no longer exists, and a conditional type that tests for `InternalBuilderBrand<...>` now matches class builders as well.

   On a class builder, the keys these types and the removal methods accept are the properties a setter can set (`WritableDataProperties<Person>`), the same ones `build()` checks. 1.x also accepted a method, a getter or a `readonly` field in `ClassBuilderWith<B, "id">` and `BuilderWithout`, and a getter or a `readonly` field in `removeRequiredProperty("id")`, which left the builder unable to build. Those now fail to compile: drop the key, since nothing could set it. In the other direction, the record form of `requiredFields` no longer has to list a getter or a `readonly` field; it may still list a `readonly` field to have the runtime check require it.

### Noticed only at run time

These compile unchanged. Search for them before upgrading (see the [checklist](#before-you-upgrade)).

9. **`static requiredTemplate` and `static requiredDataProperties` throw.** Constructing a builder that declares (or inherits) one throws a `CeriosBuilderError` with code `INVALID_OPTIONS`. In 1.x these statics were honoured silently. TypeScript reports one only when it is declared `override` (`TS4113: This member cannot have an 'override' modifier because it is not declared in the base class`); otherwise neither TypeScript nor a lint rule reports it ([section 4](#4-static-requiredtemplate--requireddataproperties--constructor-options)).
10. **The internal constructor shapes are refused.** `new Builder(data, ["id"])` (required fields as the second argument) and `new Builder(Person, data)` (a class as the first argument of a class builder) throw a `CeriosBuilderError` with code `INVALID_OPTIONS`. Pass `new Builder(data, { requiredFields: ["id"] })`.
11. **`CeriosClassAutoBuilder` checks its second argument.** 2.0 gives the factory an options object, `CeriosClassAutoBuilder(Class, { construct })`. A second argument that is not such an object (an array of keys, as an early version took), or one with an unknown key, throws a `CeriosBuilderError` with code `INVALID_OPTIONS` where the builder class is declared. 1.x ignored anything after the class. TypeScript already rejected it, so only code that bypasses the compiler is affected: remove the argument.
12. **A validator that throws is reported as a failed validation.** `build()` throws a `CeriosBuilderError` with code `VALIDATION_FAILED`, a `validationErrors` entry `Validator #0 (name) threw: <message>`, and the thrown error as `cause`. The other validators still run. In 1.x the thrown error escaped unchanged, so a `catch` that tested for `TypeError` (or any other error type) has to test `error.cause` instead. This applies to `addInstanceValidator()` validators too.
13. **`clearOptionalProperties()` throws when no required fields are configured.** It keeps the properties listed in the runtime `requiredFields`, and types do not exist at runtime. In 1.x a builder without that list lost every property, while `build()` still compiled. It now throws a `CeriosBuilderError` with code `REQUIRED_FIELDS_NOT_CONFIGURED`. Configure the required fields, preferably in the record form that the compiler checks against the type. For a `User` whose required properties are `id` and `name`:

    ```typescript
    class UserBuilder extends CeriosAutoBuilder<User>() {
    	constructor(data?: Partial<User>) {
    		super(data, { requiredFields: { id: true, name: true } });
    	}
    }
    ```

    To keep clearing every property, configure an empty list: `super(data, { requiredFields: [] })`.

14. **`JSON.stringify(builder)` throws.** In 1.x it produced the builder's internal fields (`{"_actual":{...},"_requiredFields":{},"_validators":[]}`), so a request body or log line built from a builder with a forgotten `.build()` went out without any error. It now throws a `CeriosBuilderError` with code `BUILDER_SERIALIZED`. Serialise `builder.build()`, or `builder.buildPartial()` for what has been set so far. A replacer function passed to `JSON.stringify` cannot catch this, because `toJSON` runs before the replacer. A `toJSON()` method your builder subclass declares itself is still used. Test frameworks are not affected: Vitest, Jest, Playwright and Jasmine do not call `toJSON` when they print a failing value, and `console.log(builder)` does not either.
15. **A class builder's runtime required fields count what the class supplies.** A required field the builder did not set is looked up on the instance before it is reported as missing, so a field initializer (`status = "open"`) or a value the constructor derives satisfies it. A build that threw `MISSING_REQUIRED_FIELDS` for such a field now succeeds. In that case the class is constructed before the build fails or succeeds, where 1.x failed without constructing it; if the constructor throws, the missing fields are reported with its error as `cause`. A builder that sets every required field is checked as before.
16. **A builder has no internal fields at run time.** Code that read them (`(builder as any)._actual`) now gets the generated setter for a property of that name instead of the data: use `buildPartial()`. A builder method detached from its builder (`const { build } = builder; build()`) throws a `TypeError` that says so.
17. **Node.js 20 or later is required.** `package.json` now declares `"engines": { "node": ">=20" }`; 1.x declared nothing. CI tests every release on Node 20, 22, 24 and 26. npm and pnpm only warn about an unsupported Node version unless `engine-strict` is set; Yarn 1 refuses to install.
18. **A builder shows its values, so builders with different values are no longer equal.** 1.x builders had no visible properties, so `toEqual`, `toStrictEqual` and `assert.deepStrictEqual` found any two builders of a class equal, and `console.log(builder)` printed `{}`. A builder now shows the values set so far under a symbol-keyed property, and a builder given to a test framework as the expected value matches only an equal builder. This changes three results:
    - A test that compares two builders with different values now fails. It passed by accident: compare the built objects, `a.build()` and `b.build()`.
    - `expect(builder).toEqual(expect.any(UserBuilder))` now fails, because Vitest, Jest and Playwright compare two matchers structurally. Use `expect(builder).toBeInstanceOf(UserBuilder)`.
    - A builder among the values (a forgotten `.build()`, such as `.customer(customerBuilder)`) is kept as that builder in what is built. 1.x turned it into an object without its values, so the built object had `customer: {}`. `JSON.stringify` of such a built object now throws `BUILDER_SERIALIZED`.

## Other behaviour changes you might notice

Each of these fixes a problem, but changes a result that code or a test could observe. Code that used the builders as documented needs no change.

- **Builders keep their own copy of what they are given.** A value passed to a setter, the seed object passed to the constructor, and the object handed to a validator are deep-copied. Changing an array after `.tags(tags)` no longer changes the builder, and a validator that sorts its argument in place no longer changes it either. Two properties set to the same object are built as two equal objects, no longer as one shared object. Each setter call makes one extra deep copy of its value.
- **Built-in values come out of `build()` working.** Binary data (`Buffer`, typed arrays, `DataView`, `ArrayBuffer`), `URL` and `URLSearchParams` are copied into working, independent values; 1.x rebuilt them as empty objects that threw when used. An `Error` keeps its `message`, `stack` and `cause`. A value that cannot be copied is now shared between the builder and the built object instead of being broken: `Promise`, `WeakMap`, `WeakSet`, `WeakRef`, `SharedArrayBuffer`, `Blob`, `FormData`, `Headers`, `Request`, `Response`, `AbortController`, `AbortSignal`, `ReadableStream`, `WritableStream`.
- **A subclass of a built-in keeps its class, and arrays keep their holes.** A class extending `Array`, `Map`, `Set`, `Date`, `RegExp`, `URL` or `URLSearchParams` comes out as that class with its methods, where 1.x gave the plain built-in. `[1, , 3]` stays sparse: `toEqual` treats it as before, `toStrictEqual` no longer equals a dense array with `undefined` in the hole.
- **`buildDeepFrozen()` and `buildDeepSealed()` reach into `Map` and `Set`.** The objects stored in them are frozen or sealed too. Typed arrays, `DataView`s and the values that cannot be copied are left as they are: JavaScript refuses to freeze typed arrays, and the caller still holds the same uncopyable object.
- **Symbol-keyed values are carried through.** 1.x dropped a value under a symbol key from nested values, seed data, `from()`, `clone()` and every build. Enumerable symbol keys are kept now.
- **A required field with a dot in its own name works.** `requiredFields: { "odata.type": true }` refers to the property named `odata.type` when the builder holds one, and is read as a nested path otherwise. In 1.x such a property was always reported missing, and `clearOptionalProperties()` dropped it.
- **A builder is no longer mistaken for a matcher.** With a forgotten `.build()`, 1.x gave misleading results: `expect(order).toMatchObject({ customer: builder })` passed for any `customer`, `expect([1]).toContainEqual(builder)` passed in Jest, and `expect(actual).toEqual(builder)` failed in Jest with "Unexpected return from a matcher function." A builder in the expected value now matches only an equal builder (breaking change 18), so these fail with the framework's normal "not equal" message.
- **Every error the builder raises is a `CeriosBuilderError` with a `code`.** Two errors are not the builder's own and pass through unchanged: one thrown by the class constructor or `construct` (it becomes the `cause` of the missing-fields error when a required field was not set), and the `TypeError` of a builder method called without its builder (breaking change 16). Invalid constructor options and an unsafe property key (`__proto__`) threw a plain `Error`; they throw a `CeriosBuilderError` with the same message now, which is still `instanceof Error`. The message for missing required fields, and the one for a validator that returned `false`, gained a hint at the end. Each message still starts with the same text, and `missingFields` and `validationErrors` are unchanged; only a test that compares the whole message exactly needs updating.
- **A generic class without its type argument is a compile error.** `class BoxBuilder extends CeriosClassAutoBuilder(Box) {}` for `class Box<T>`, whose constructor takes `Partial<Box<T>>`, compiled in 1.x into a builder without setters. It now fails, and the message says to pass the class type: `CeriosClassAutoBuilder<Box<number>>(Box)`.
- **Editor text reads better.** Hovers and build errors show `BuilderWithProperty<UserBuilder, User, "id">` where 1.x showed `InternalBuilderStep<...>`, and `build()` inside your own builder method names the properties (`RequiredPropertiesNotSet<"id" | "name", this, ...>`) instead of a truncated type.
- **Setters and builds are faster:** a copy-on-write step copies fewer properties.

## New in 2.0

- **`construct`: build any class.** `CeriosClassAutoBuilder(Point, { construct: (data) => new Point(data.x ?? 0, data.y ?? 0) })` builds a class whose constructor does not take one data object: positional parameters, required arguments, an abstract base class. `construct` receives a copy of the values set so far and returns the instance; nothing is assigned afterwards. Types: `ClassAutoBuilderOptions<T>`, `ClassConstructFunction<T>`. See [Making the instance yourself](README.md#making-the-instance-yourself-construct).
- **One set of helper types.** `BuilderWith`, `BuilderWithout`, `BuilderWithProperty` and `BuilderComposerFromFactory` work on class builders too. On a class builder the keys are its data properties, and `BuilderWith<PersonBuilder>` means every data property that has a setter (not a `readonly` field or a getter). The `Class` variants are removed (breaking change 8). `AutoBuilderBase` / `ClassAutoBuilderBase` and the other pairs that take the type being built rather than a builder stay two types: a class type cannot be told apart from an object type.
- **`CeriosBuilderError.code`** says what failed: `MISSING_REQUIRED_FIELDS`, `VALIDATION_FAILED`, `INVALID_OPTIONS`, `UNSAFE_PROPERTY_KEY`, `READ_ONLY_ACCESSOR`, `REQUIRED_FIELDS_NOT_CONFIGURED` or `BUILDER_SERIALIZED` (type `CeriosBuilderErrorCode`). The constructor takes an optional fourth argument, `{ code, cause }` (type `CeriosBuilderErrorOptions`).
- **`addInstanceValidator()`** on class builders: a validator that receives the built instance, so it can call methods and read getters.
- **`setProperty(key, value)`** on both auto builders, typed like a generated setter: for a symbol key, a property named like a `Prop` setter (`buildProp`), or a key computed in a custom method.
- **`builderClone`**: a symbol under which a class with `#private` fields (or other state the builder cannot copy) provides its own copy method.
- **`BuilderWithout`**: the return type for a custom method that removes properties, the counterpart of `BuilderWith`. Base-builder functions can call `removeRequiredProperty()` and `clearOptionalProperties()` in shared methods.
- **Types that did not work in 1.x do now:** self-referencing types; properties with a numeric key, which get a setter (`builder[0](...)`); functions with parameters on the result of `buildDeepFrozen()` (`frozen.callback("x")`, `frozen.map.get("k")`); and a required property that allows `null`, which may be left out of the record form of `requiredFields` so that `null` is accepted.

## Migrating from the hand-written builders

The auto builders keep the complete compile-time guarantee — `build()` does not compile until every required property is set — but generate every setter for you. The sections below show the before/after for each feature.

## 1. Basic builder: drop the setter wrappers

**Before** — every property needs a hand-written `setProperty` wrapper:

```typescript
class UserBuilder extends CeriosBuilder<User> {
	static create() {
		return new UserBuilder({});
	}

	id(value: string) {
		return this.setProperty("id", value);
	}

	name(value: string) {
		return this.setProperty("name", value);
	}

	email(value: string) {
		return this.setProperty("email", value);
	}
}
```

**After** — the setters are generated; only real logic remains:

```typescript
class UserBuilder extends CeriosAutoBuilder<User>() {
	static create(): UserBuilder {
		return new UserBuilder({});
	}
}

const user = UserBuilder.create().id("1").name("Alice").email("a@b.io").build();
```

Note the `()` — `CeriosAutoBuilder<User>()` is a factory call that returns the base class.

## 2. Class builder: drop the constructor plumbing

**Before** — the subclass constructor forwards the class constructor (and, if it wants `setRequiredFields`/`addValidator` to survive copy-on-write, the whole internal 4-argument shape):

```typescript
class PersonBuilder extends CeriosClassBuilder<Person> {
	constructor(classConstructor: ClassConstructor<Person> = Person, data: Partial<Person> = {}) {
		super(classConstructor, data);
	}

	static create() {
		return new PersonBuilder(Person);
	}

	name(value: string) {
		return this.setProperty("name", value);
	}
}
```

**After** — the class is passed once, to the factory; the constructor is just `(data?, init?)`:

```typescript
class PersonBuilder extends CeriosClassAutoBuilder(Person) {
	static create(): PersonBuilder {
		return new PersonBuilder();
	}
}

const person = PersonBuilder.create().name("Alice").age(30).build();
person.greet(); // real instance - methods, getters, and decorators preserved
```

Methods are excluded from the generated setters and from the required-property check automatically.

## 3. Custom fluent methods

Custom methods carry over unchanged — they are ordinary class methods that delegate to the generated setters. Leave the return type to inference, or use `BuilderWith` if your lint requires explicit return types (it works on class builders since 2.0, replacing `ClassBuilderWith`):

```typescript
class UserBuilder extends CeriosAutoBuilder<User>() {
	static create(): UserBuilder {
		return new UserBuilder({});
	}

	asAdmin(): BuilderWith<this, "role", UserBuilder> {
		return this.role("admin");
	}
}
```

`BuilderWith<this, "role", UserBuilder>` replaces the removed `BuilderStep<this, User, "role">` — the built type is derived from the builder, so you never repeat it. In instance methods always start with `this`, not the class name, so previously set keys are preserved, and end with the builder class, so the keys autocomplete inside the quotes. Static factories start with the class instead (`BuilderWith<UserBuilder, "role">`). See [Return types](README.md#return-types) for the full table.

**A custom method cannot reuse a property's exact name** — the method would shadow the generated setter it needs to call. Give it a distinct name:

```typescript
// Before (hand-written): name(value) { return this.setProperty("name", value.trim()); }
// After:
trimmedName(value: string): BuilderWith<this, "name", UserBuilder> {
	return this.name(value.trim());
}
```

## 4. `static requiredTemplate` / `requiredDataProperties` → constructor options

Runtime validation of required fields moves from the removed statics to the constructor options (or `setRequiredFields()`), identical on both auto builders:

```typescript
class UserBuilder extends CeriosAutoBuilder<User>() {
	constructor(data?: Partial<User>) {
		super(data, {
			requiredFields: { id: true, name: true, email: true },
			validators: [(u): boolean | string => (u.email?.includes("@") ? true : "Invalid email")],
		});
	}

	static create(): UserBuilder {
		return new UserBuilder();
	}
}
```

Prefer the exhaustive **record form** (`{ id: true, ... }`): adding a required property to `User` then fails to compile here, so runtime validation cannot silently fall behind. The **array form** (`["id", "name", "email"]`) is still available and is the one to use for nested dot-notation paths (`"order.details.customerId"`).

**A builder that still declares one of these statics throws when it is constructed**, with a `CeriosBuilderError` (code `INVALID_OPTIONS`) naming the builder and the static. Only a static declared `override` is reported by TypeScript (TS4113), so search for the others before upgrading: `grep -rnE "static[[:space:]]+((override|readonly)[[:space:]]+)*(requiredTemplate|requiredDataProperties)" src`.

The options object is the exported `BuilderInit` type, should you need to name it — for example to build the `init` argument up front before passing it to `super()`:

```typescript
const userInit: BuilderInit<User, Path<User>> = { requiredFields: { id: true, name: true, email: true } };

// Class builders track data properties only:
const personInit: BuilderInit<Person, ClassPath<Person>, DataPropertiesOnly<Person>> = { requiredFields: ["name"] };
```

## 5. `setNestedProperty` → a director composing multiple builders

The dot-path helper is deliberately **not** part of the auto builders. Instead of one builder writing deep paths into one big object, give each level its own small builder and put the assembly recipe in a **director**:

```typescript
class AddressBuilder extends CeriosAutoBuilder<Address>() {
	static create(): AddressBuilder {
		return new AddressBuilder({});
	}

	static createDomestic(): BuilderWith<AddressBuilder, "country"> {
		return AddressBuilder.create().country("USA");
	}
}

class OrderDetailsBuilder extends CeriosAutoBuilder<OrderDetails>() {
	static create(): OrderDetailsBuilder {
		return new OrderDetailsBuilder({});
	}

	static createPending(): BuilderWith<OrderDetailsBuilder, "status"> {
		return OrderDetailsBuilder.create().status("pending");
	}
}

class OrderRequestBuilder extends CeriosAutoBuilder<OrderRequest>() {
	static create(): OrderRequestBuilder {
		return new OrderRequestBuilder({});
	}
}

/** One place that knows how a complete OrderRequest is put together. */
class OrderRequestDirector {
	static standardOrder(input: { customerId: string; totalAmount: number; street: string; city: string }): OrderRequest {
		const shippingAddress = AddressBuilder.createDomestic().street(input.street).city(input.city).build();

		const details = OrderDetailsBuilder.createPending()
			.customerId(input.customerId)
			.totalAmount(input.totalAmount)
			.shippingAddress(shippingAddress)
			.build();

		return OrderRequestBuilder.create().order({ details }).build();
	}
}
```

Compared to `setNestedProperty("Order.Details.ShippingAddress.Street", ...)`:

- every level is compile-time checked by its own builder — a missing `city` is a compile error, not a runtime surprise;
- each child builder is reusable on its own and in other directors;
- callers can customize a level through a callback (`BuilderComposerFromFactory`) without the director losing control of the recipe.

The runnable version of this example lives in [tests/cerios-auto-builder/cerios-auto-builder-director.test.ts](tests/cerios-auto-builder/cerios-auto-builder-director.test.ts).

For a one-off small update, a custom method replacing the whole root property also works:

```typescript
inCity(city: string): BuilderWith<this, "address", CustomerBuilder> {
	const address = this.buildPartial().address ?? { street: "", city: "", country: "" };
	return this.address({ ...address, city });
}
```

## 6. `addToArrayProperty` → a custom method on the root setter

```typescript
// Before: addTag(tag: string) { return this.addToArrayProperty("tags", tag); }
// After:
addTag(tag: string): BuilderWith<this, "tags", PostBuilder> {
	return this.tags([...(this.buildPartial().tags ?? []), tag]);
}
```

## 7. Generic base builder classes → base-builder functions

A hand-written base builder generic over a base type cannot be ported literally: `class B<T> extends CeriosAutoBuilder<T>()` is illegal, because a base-class expression cannot reference the class's own type parameter. It also isn't needed for the setters — auto builders generate setters for inherited properties automatically, so only the **shared custom methods** still have to move. They go into a **base-builder function**, constrained on `AutoBuilderBase<TBase>` (`ClassAutoBuilderBase<TBase>` for classes) and returned as `BuilderExtension`:

```typescript
// Before: shared setters and helpers in an abstract generic base class
abstract class BasePostRequestBuilder<T extends BasePostRequest> extends CeriosBuilder<T> {
	postId(value: T["postId"]): BuilderStep<this, T, "postId"> {
		return this.setProperty("postId", value);
	}
	addTag(value: string): BuilderStep<this, T, "tags"> {
		return this.setProperty("tags", [...(this.buildPartial().tags ?? []), value] as T["tags"]);
	}
}
class CreatePostRequestBuilder extends BasePostRequestBuilder<CreatePostRequest> {
	authorId(value: string): BuilderStep<this, CreatePostRequest, "authorId"> {
		return this.setProperty("authorId", value);
	}
}

// After: setters exist automatically; only shared helpers need a home
function BasePostRequestBuilder<TBuilder extends AutoBuilderBase<BasePostRequest>>(Builder: TBuilder) {
	abstract class PostRequestBuilder extends Builder {
		addTag(tag: string) {
			return this.tags([...(this.buildPartial().tags ?? []), tag]);
		}
	}
	return PostRequestBuilder as BuilderExtension<TBuilder, PostRequestBuilder>;
}
class CreatePostRequestBuilder extends BasePostRequestBuilder(CeriosAutoBuilder<CreatePostRequest>()) {
	static create(): CreatePostRequestBuilder {
		return new CreatePostRequestBuilder({}, { requiredFields: ["postId", "title", "content", "authorId"] });
	}
}
```

Keep the function's name identical to the abstract class it replaces and the extends clause stays recognizable. Each derived builder keeps its full API — all setters, its own required fields, `clone()`, static `from()` — and shared setter calls count toward the derived compile-time gate. One nuance: a shared method setting a property the derived type strengthens from optional to required brands only the base flavor when its return type is inferred. Annotate it with `BuilderWith<this, "title">`, which brands the derived type's property, or set the property through the derived builder's own setter. See the README section [Base Types and Shared Builder Logic](README.md#-base-types-and-shared-builder-logic).

## 8. Everything that carries over unchanged

The full builder API is inherited by the auto builders — no changes needed for:

- all build variants: `build`, `buildWithoutRuntimeValidation`, `buildWithoutCompileTimeValidation`, `buildUnsafe`, `buildPartial`, `buildFrozen`, `buildDeepFrozen`, `buildSealed`, `buildDeepSealed`
- `addValidator()`, `addInstanceValidator()` (class builders), `setRequiredFields()`, `removeOptionalProperty()`, `removeRequiredProperty()`, `clearOptionalProperties()`, `clone()`
- `CeriosBuilderError` with `missingFields` / `validationErrors`
- nested-builder composition with `BuilderComposerFromFactory` (on class builders too, replacing `ClassBuilderComposerFromFactory`)

`static from()` gets **better**: `CeriosClassAutoBuilder(...).from(instance)` takes just the instance (the removed `CeriosClassBuilder.from` needed the class constructor as a first argument), and the removed `CeriosBuilder.from()` requirement of a _public_ subclass constructor disappears.

## 9. Behavioral notes on the auto builders

- **Reserved names**: a property named like a public builder method (`build`, `clone`, `then`, ...) gets a `Prop`-suffixed setter (`buildProp`); the real method keeps its name. Every other name gets a setter under its own name.
- **Non-identifier keys** (`"content-type"`) are set with bracket access: `builder["content-type"]("application/json")`. A numeric key works the same way: `builder[0]("first")`.
- **All-optional types build immediately**: `build()` is available on a fresh builder when the type has no required properties.
- Setters are generated by a `Proxy`; `await builder` gives the builder back, as for any object. `JSON.stringify(builder)` throws (see [Breaking changes](#breaking-changes)): serialise `build()` or `buildPartial()`.
- **Builders keep their own copy of what they are given**: changing an object or array after passing it to a setter, to the constructor or to `from()` does not change the builder, and a validator that modifies its argument does not either.
- **Class builders can validate the built instance**: `addValidator()` validators receive the collected values, before the class is instantiated. `addInstanceValidator()` adds one that runs on the instance, so it can call methods and read getters.
- **Declare a class's constructor parameter without a default**: `constructor(data?: Partial<T>)`. Values such a constructor derives from the data are kept, and the rest is assigned after construction. A constructor with a default (`data: Partial<T> = {}`) or a rest parameter, and a subclass without its own constructor, have `length` 0, which the builder reads as "takes no data": every value is assigned over what they derived. See "How the class constructor is used" in the README.
- **Setters are linked to your properties in the editor**: Ctrl+Click on a setter opens the property it sets, and hovering it shows the property's documentation comment (except for `Prop`-suffixed setters).
- **A too-early `build()` names what is missing**: the compile error ends with `MissingRequiredProperties<"name" | "role">`.
- **The class auto builder generates setters for writable public data properties only.** Methods, getter-only accessors, and `readonly` fields get no setter — a class owns its `readonly` fields through its own constructor, so seed them with `new Builder({ id: "1" })` or `Builder.from(instance)` rather than a setter. Setting a getter-only accessor is now a compile error; a runtime `CeriosBuilderError` naming the accessor also guards untyped access and seed data (replacing the former `TypeError: Cannot set property ... which has only a getter` at build time). Enforce a genuinely required `readonly` field with runtime `requiredFields`.

## 10. Removed helper types

These helper types were deprecated in 1.x and are removed in 2.0. Each one has a shorter replacement that derives the built type from the builder:

| Removed                                                    | Replacement                                                                   |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `BuilderStep<this, User, "role">`                          | `BuilderWith<this, "role", UserBuilder>`                                      |
| `BuilderPreset<UserBuilder, User, "role">`                 | `BuilderWith<UserBuilder, "role">`                                            |
| `BuilderComposer<AddressBuilder, Address, "country">`      | `BuilderComposerFromFactory<typeof AddressBuilder.createWithDefaults>`        |
| `UserBuilder & BuildGate<User>`                            | `BuilderWith<UserBuilder>`                                                    |
| `RequiredFieldsTemplate<User>`                             | `RequiredFieldsRecord<User>`, or `ReadonlyArray<Path<User>>` for nested paths |
| `CeriosBrand<T>`, `BuilderType<B>`                         | `BuilderWith` / `BuilderComposerFromFactory`                                  |
| `ClassBuilderStep`, `ClassBuilderPreset`, `ClassBuildGate` | `BuilderWith`                                                                 |
| `ClassBuilderComposer`                                     | `BuilderComposerFromFactory`                                                  |
| `CeriosClassBrand<T>`                                      | `BuilderWith` / `BuilderComposerFromFactory`                                  |
| `InternalBuilderStep` / `InternalClassBuilderStep`         | `BuilderWithProperty`                                                         |

You never need to write `BuilderWithProperty` yourself: it is the type a generated setter returns, shown in hovers and in the too-early `build()` error ("a `UserBuilder` with `id` set"). Annotate your own methods with `BuilderWith`.
