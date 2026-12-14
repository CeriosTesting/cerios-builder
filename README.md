# @cerios/cerios-builder

A TypeScript builder pattern library with **compile-time type safety** and **zero boilerplate**. Extend an auto builder and you get an automatic, fully typed setter for every property — and `build()` is a compile error until every required property has been set.

## 🚀 Features

- **Zero Boilerplate**: `CeriosAutoBuilder<T>()` / `CeriosClassAutoBuilder(Class)` generate every setter — no hand-written wrappers
- **Type-Safe Building**: Compile-time validation ensures all required properties are set before `build()` compiles
- **Class Support**: Build real class instances — methods, getters, decorators, and prototype chains preserved
- **Flexible Runtime Validation**: Required-field checks and custom validators, independent of the compile-time tracking
- **Immutability Options**: Frozen or sealed results, shallow or deep
- **Composable**: Nested-builder callbacks and the director pattern for deep structures
- **Immutable Builders**: Every setter is copy-on-write — forked builders never affect each other
- **TypeScript First**: Built with TypeScript, for TypeScript

## 📦 Installation

```bash
npm install @cerios/cerios-builder
```

dev install

```bash
npm install --save-dev @cerios/cerios-builder
```

**Requirements:** Node.js 20 or later, and TypeScript 5.4 or later. CI tests every release on Node 20, 22, 24 and 26, and type-checks it with TypeScript 5.4, 6 and 7.

## 🎯 Quick Start

```typescript
import { CeriosAutoBuilder } from "@cerios/cerios-builder";

// 1. Define your type
type User = {
	id: string;
	name: string;
	email: string;
	role: string;
	age?: number;
};

// 2. Extend the auto builder - every property gets a setter automatically
class UserBuilder extends CeriosAutoBuilder<User>() {
	static create(): UserBuilder {
		return new UserBuilder({});
	}

	// Custom logic is an ordinary method delegating to a generated setter
	asAdmin() {
		return this.role("admin");
	}
}

// 3. Build - all required properties enforced at compile time
const user = UserBuilder.create().id("1").name("Alice").email("a@b.io").asAdmin().build();

// ❌ Compile error that names what is missing:
// UserBuilder.create().id("1").name("Alice").build();
//   The 'this' context of type '...' is not assignable to method's 'this' of type
//   'MissingRequiredProperties<"email" | "role">'.

// ✅ Optional properties can be omitted (age is optional)
```

Every property becomes a bare setter (`id`, `name`, …). Custom methods use those setters on `this` and mix freely into the chain, each contributing to the compile-time required-field tracking. If the type has **no** required properties at all, `build()` is available immediately.

The setters are linked to your type in the editor: **Ctrl+Click** (Go to Definition) on `.name(...)` opens `name` in `User`, hovering it shows that property's documentation comment, and renaming the property also renames the setter calls.

> **TypeScript 7 (native):** hovering a setter does not show the property's documentation comment yet. TypeScript 7 does not show it for any mapped-type property (not even `Partial<T>`). Ctrl+Click still opens the property, where the comment is. TypeScript 6 and earlier, including the version VS Code bundles, show it.

## 🧩 Building Classes: `CeriosClassAutoBuilder`

Building instantiates the real class, so methods, getters, and decorators are preserved. Setters are generated for **writable** data properties only: methods, getter-only accessors, and `readonly` fields get no setter and don't count toward the required-property check — a class's `readonly` fields are seeded through its own constructor (see [Limitations](#️-limitations)):

```typescript
import { CeriosClassAutoBuilder } from "@cerios/cerios-builder";

class Person {
	name!: string;
	age!: number;
	email?: string;

	constructor(data?: Partial<Person>) {
		if (data) Object.assign(this, data);
	}

	greet(): string {
		return `Hi, ${this.name}`;
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {
	static create(): PersonBuilder {
		return new PersonBuilder();
	}
}

const person = PersonBuilder.create().name("Alice").age(30).build();
person.greet(); // "Hi, Alice"
person instanceof Person; // true
```

For a **generic class**, pass the class type as a type argument: `CeriosClassAutoBuilder<Box<number>>(Box)`. TypeScript cannot choose the type parameters from the class alone. When the constructor takes data that mentions them (`constructor(data?: Partial<Box<T>>)`), the call is a compile error whose message says to pass the type argument. With `construct`, the type parameters become `any` and the setters accept anything.

### How the class constructor is used

Unless you pass [`construct`](#making-the-instance-yourself-construct), `build()` calls `new Person(data)` with a copy of the values set on the builder, then fills in what the constructor left out:

- A value the constructor stored as it was is left alone.
- A value the constructor **derived** from the data (trimmed, converted, wrapped) is kept — the builder does not overwrite it with the raw value.
- Any other value is assigned afterwards. This is what makes a class without a constructor work, and what lets a value set through the builder win over a field initializer (`tags: string[] = []`).

To tell a derived value from a field initializer's, the builder constructs the class once without data, the first time it builds that class, and compares: a value the instance holds that differs from what the class gives without data counts as derived. Declare the constructor's parameter **without a default**, as `constructor(data?: Partial<Person>)`:

- A constructor whose `length` is 0 is taken not to use its data, and every value is assigned afterwards, over anything it derived. That covers a parameter with a default (`constructor(data: Partial<Person> = {})`), a rest parameter, and a subclass without a constructor of its own (`class Admin extends Person {}`) — JavaScript reports all of them as taking no arguments. Give such a subclass `constructor(data?: Partial<Admin>) { super(data); }`.
- A field whose initializer gives a different value every time (`id = crypto.randomUUID()`, `createdAt = new Date()`) looks derived, so on a class whose constructor declares its parameter, a value set for it through the builder is dropped unless the constructor stores it as it is: `this.id = data?.id ?? crypto.randomUUID()`.
- A constructor that throws when called without data has no defaults to compare with, so every value is assigned afterwards.

The class is constructed once per build, and the copy it receives is its own to keep or change.

### Making the instance yourself: `construct`

A class whose constructor does not take one data object — positional parameters, required arguments, an abstract base class — cannot be built with `new Class(data)`. Pass `construct` to say how to make it:

```typescript
class Point {
	label?: string;

	constructor(
		readonly x: number,
		readonly y: number,
	) {}
}

class PointBuilder extends CeriosClassAutoBuilder(Point, {
	construct: (data) => Object.assign(new Point(data.x ?? 0, data.y ?? 0), { label: data.label }),
}) {}

const point = new PointBuilder({ x: 3, y: 4 }).label("origin offset").build();
```

- `construct` receives a copy of the values set so far (`Partial<DataPropertiesOnly<Point>>`) and must return an instance of the class. Anything else throws a `CeriosBuilderError` with code `INVALID_OPTIONS` when building.
- **Nothing is assigned afterwards.** None of the rules above apply: a value `construct` does not pass on is not on the built instance. That is what makes it predictable, and what makes it the way out of the limitations above (a default parameter, a field initializer that changes every time).
- It runs in every build method except `buildPartial()`. In the validating ones it runs after the required-field check and the validators, and before the [instance validators](#validating-the-built-instance-addinstancevalidator). When a runtime required field is not set on the builder, `construct` runs first instead, so that the check can count a value it supplies, as it does a field initializer's.
- With `construct`, the class may have any constructor: abstract, where `construct` returns an instance of a subclass, or `private` / `protected`, where it calls the class's own factory (`Token.of(data.value)`). Without it, a class whose constructor does not accept `(data?: Partial<T>)` is a compile error.
- A `readonly` field or a getter has no setter. Pass its value in the seed data (`new PointBuilder({ x: 3, y: 4 })`); `construct` receives it with the rest. A getter's value is accepted there only with `construct`, because without it the value would be assigned to the instance.
- `CeriosClassAutoBuilder(Point, { construct })` returns the same base class for the same class and the same function. Declare the function once, or pass the options once in the `extends` clause as above; an arrow function written inline in two places makes two different base classes, which only matters if you compare them or use `instanceof` across them.
- An unknown option, or a `construct` that is not a function, throws `INVALID_OPTIONS` where the builder class is declared. So does a class passed as `construct` (`construct: Point`): a class cannot be called without `new`, so write `(data) => new Point(...)`.

## ✍️ Custom Methods

### Return types

Leave the return type off and TypeScript infers it, so the brand keeps flowing and `build()` stays fully checked. If your lint requires explicit return types, use `BuilderWith<>`, for object and class builders alike. It takes the **builder** and the **keys the method sets** — the built type is derived from the builder, so you never repeat it:

```typescript
import { BuilderWith, CeriosAutoBuilder } from "@cerios/cerios-builder";

class AddressBuilder extends CeriosAutoBuilder<Address>() {
	static create(): AddressBuilder {
		return new AddressBuilder({});
	}

	static createWithDefaults(): BuilderWith<AddressBuilder, "country"> {
		return AddressBuilder.create().country("NL");
	}

	static createComplete(): BuilderWith<AddressBuilder> {
		return AddressBuilder.create().country("NL").street("Main St").city("Rotterdam");
	}

	inRotterdam(): BuilderWith<this, "city", AddressBuilder> {
		return this.city("Rotterdam");
	}
}
```

Pick the form by **where the method lives**, then list the **keys it sets** (leave them out when it sets every key):

| Where the method lives                                                                        | Return type                                                                                                                                                  |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `static` factory, nothing preset                                                              | `AddressBuilder`                                                                                                                                             |
| `static` factory, some keys preset                                                            | `BuilderWith<AddressBuilder, "country">`                                                                                                                     |
| `static` factory, every key preset                                                            | `BuilderWith<AddressBuilder>`                                                                                                                                |
| Instance method                                                                               | `BuilderWith<this, "city", AddressBuilder>` (several keys: `"city" \| "street"`)                                                                             |
| Instance method that sets every key                                                           | `BuilderWith<this>`                                                                                                                                          |
| Instance method that another custom method calls                                              | `BuilderWith<Self, "city", AddressBuilder>` with `<Self extends AddressBuilder>(this: Self)`, see [below](#a-custom-method-that-calls-another-custom-method) |
| Shared method in a [base-builder function](#sharing-custom-methods-the-base-builder-function) | `BuilderWith<this, "tags">`, the only place without the class, since there is no class to name                                                               |
| Instance method that removes keys                                                             | `BuilderWithout<this, "name", AddressBuilder>`, see [Removing in a custom method](#removing-in-a-custom-method)                                              |
| Class builders                                                                                | the same types; on a class builder the keys are its data properties, and `BuilderWith<PersonBuilder>` means every data property that has a setter            |

- **Static factories start with the class**: there is no `this` yet, so the chain starts empty.
- **Instance methods start with `this`**: `this` keeps everything set earlier in the chain. Naming the class there instead would return a plain `AddressBuilder` and discard that, so `build()` would stop compiling.
- **The class at the end only gives autocomplete**: editors cannot list property names for `this`, so they look them up in the class. It does not change the type. In a new method, type the class first (`BuilderWith<this, "", AddressBuilder>`), then fill in the quotes.

> **Tip:** VS Code only suggests inside quotes when you type the opening quote or press **Ctrl+Space**. To get suggestions while typing inside a string, set `"editor.quickSuggestions": { "strings": "on" }`.

### A custom method that calls another custom method

Give the method that gets called a generic `this` parameter. With a plain `this` (or a `BuilderWith<this, ...>` return type), TypeScript resolves the called method on the builder class, so what the earlier call in the chain set is lost and `build()` reports it missing:

```typescript
class UserBuilder extends CeriosAutoBuilder<User>() {
	withId<Self extends UserBuilder>(this: Self): BuilderWith<Self, "id", UserBuilder> {
		return this.id("1");
	}

	withName<Self extends UserBuilder>(this: Self): BuilderWith<Self, "name", UserBuilder> {
		return this.name("n");
	}

	complete<Self extends UserBuilder>(this: Self): BuilderWith<Self, "id" | "name", UserBuilder> {
		return this.withId().withName();
	}
}
```

`Self` is the builder the method is called on, with everything set so far, the same way the generated setters are typed. Chaining generated setters (`this.id("1").name("n")`) needs nothing extra.

### Builder fields

Fields you add to a builder subclass (a `Map` cache, a counter) survive every setter call — but they are carried **by reference**: each setter returns a copy-on-write fork, and all forks and clones share the same field instances. Only the target data is deep-cloned. Keep anything fork-specific in the target data itself; builder fields are for genuinely shared state such as memoized lookups.

### Method names

A custom method **cannot reuse a property's exact name** — the method would shadow the generated setter it needs to call. Give it a distinct name and delegate:

```typescript
class PostBuilder extends CeriosAutoBuilder<Post>() {
	trimmedTitle(value: string): BuilderWith<this, "title", PostBuilder> {
		return this.title(value.trim());
	}

	addTag(tag: string): BuilderWith<this, "tags", PostBuilder> {
		return this.tags([...(this.buildPartial().tags ?? []), tag]);
	}
}
```

### Reserved Names and Non-Identifier Keys

- A property whose name collides with a builder method — the public methods (`build`, `clone`, `setRequiredFields`, `addValidator`, `setProperty`, ...), `then`, `toJSON`, `asymmetricMatch` and the members every object has (`constructor`, `toString`, ...) — gets a **`Prop`-suffixed** setter instead, and the real method keeps its name. The builder has no other members, so every other name gets a setter under its own name:

  ```typescript
  type Config = { url: string; build: number };
  class ConfigBuilder extends CeriosAutoBuilder<Config>() {
  	/* ... */
  }
  ConfigBuilder.create().url("/x").buildProp(3).build(); // buildProp sets `build`; build() still builds
  ```

- A property whose name isn't a valid identifier (for example `"content-type"`) keeps its exact name and is set with **bracket access** — fully type-safe:

  ```typescript
  builder["content-type"]("application/json");
  ```

  A numeric key works the same way: `builder[0](value)`, or `builder[Priority.High](value)` for a numeric enum member used as a key.

- **`setProperty(key, value)`** sets any property, and is what every generated setter calls. Use it for a property without a generated setter (a symbol key, or a property named like a `Prop` setter such as `buildProp`) or for a key computed in a custom method. It is typed like a generated setter: the value must match the property, and the property counts toward `build()`'s compile-time check. On a class builder it accepts the writable data properties only.

  ```typescript
  const entityId = Symbol("entityId");
  EntityBuilder.create().setProperty(entityId, "e-1").name("Alice").build();
  ```

  When the key is a union (a variable typed `keyof Entity`), nothing is counted as set, because the compiler cannot know which property was.

## 🧬 Base Types and Shared Builder Logic

### Derived types just work

Setters are generated from `keyof T`, which includes everything inherited — so a builder for a derived type automatically has setters for the base properties too. No base builder is needed just to share setters:

```typescript
type BasePostRequest = { postId: string; title?: string; tags?: string[] };
type CreatePostRequest = BasePostRequest & { title: string; authorId: string };

class CreatePostRequestBuilder extends CeriosAutoBuilder<CreatePostRequest>() {}
// .postId(), .title(), .tags() and .authorId() all exist, fully typed
```

The same holds for class hierarchies: `CeriosClassAutoBuilder(Order)` where `class Order extends BaseEntity` generates setters for the inherited data properties, and building runs the real constructor chain — the result is `instanceof` both classes with all inherited methods intact.

### Sharing custom methods: the base-builder function

Custom methods you want to reuse across several derived types go in a **base-builder function**: a function constrained on `AutoBuilderBase<TBase>` (or `ClassAutoBuilderBase<TBase>` for classes) that layers the shared methods on top of each concrete auto builder. Name it after the abstract base builder class you would have written by hand — the extends clause then reads the same:

```typescript
import { AutoBuilderBase, BuilderExtension, CeriosAutoBuilder } from "@cerios/cerios-builder";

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
		return new CreatePostRequestBuilder({}, { requiredFields: ["postId", "title", "authorId"] });
	}
}
```

Inside the function, `this` exposes a setter for every property of the base type plus the brand-free part of the build/state API: `buildPartial()`, `buildUnsafe()`, `buildWithoutCompileTimeValidation()`, `clone()`, `addValidator()` (and `addInstanceValidator()` on a class builder), `removeRequiredProperty()`, `clearOptionalProperties()`, and `setProperty()` — so shared methods can fork, validate, remove, and build, and set a base property that has no generated setter (a symbol key, or a name like `build` whose setter is `buildProp`). `setProperty()` brands the build gate like the setter for that key; on a class builder it takes the writable data properties. (The compile-gated variants like `build()` need the derived builder's brand and stay derived-only. `removeOptionalProperty()` stays derived-only too: a derived type may make an optional base property required, and its builder then no longer accepts that key there.) Each derived builder keeps its own full API: all setters, per-builder required fields, and the static `from()`. Setter calls in shared methods brand the build gate like any other setter, so `create().addTag("x")` counts toward compile-time validation — and if your lint requires explicit return types, `BuilderWith<this, "tags">` works on shared methods as in [Custom Methods](#️-custom-methods). This is the one place to leave the builder class off: inside a base-builder function there is no concrete builder class to name, so the keys don't autocomplete here. The `BuilderExtension<TBuilder, TShared>` return type is what keeps the derived setters and statics visible on the result — don't leave it off.

For class hierarchies the shape is identical; the base class may be abstract, because it is only used as a type:

```typescript
import { BuilderExtension, CeriosClassAutoBuilder, ClassAutoBuilderBase } from "@cerios/cerios-builder";

abstract class BaseEntity {
	id!: string;
	createdAt?: Date;
}

function BaseEntityBuilder<TBuilder extends ClassAutoBuilderBase<BaseEntity>>(Builder: TBuilder) {
	abstract class EntityBuilder extends Builder {
		createdNow() {
			return this.createdAt(new Date());
		}
	}
	return EntityBuilder as BuilderExtension<TBuilder, EntityBuilder>;
}

class OrderBuilder extends BaseEntityBuilder(CeriosClassAutoBuilder(Order)) {}
class CustomerBuilder extends BaseEntityBuilder(CeriosClassAutoBuilder(Customer)) {}
```

One nuance: when a derived type **strengthens** an optional base property to required (like `title` above), a shared method whose return type is _inferred_ brands the _base_ type's optional flavor, which doesn't count toward the derived build gate. Annotating the shared method with `BuilderWith<this, "title">` fixes this: `BuilderWith` re-resolves the brand against the concrete builder's own target at the call site, so the same call satisfies the strengthened gate. Prefer the annotation on any shared method that sets a property a derived type might strengthen.

## ✅ Required Fields and Validators

Compile-time tracking works on its own. On top of it, both auto builders accept the same constructor options for **runtime** validation, so a subclass declares everything once:

```typescript
class UserBuilder extends CeriosAutoBuilder<User>() {
	constructor(data?: Partial<User>) {
		super(data, {
			requiredFields: { id: true, name: true, email: true, role: true },
			validators: [(u): boolean | string => (u.email?.includes("@") ? true : "Invalid email")],
		});
	}

	static create(): UserBuilder {
		return new UserBuilder();
	}
}
```

### Record form vs array form

The **record form** (`{ id: true, ... }`) is exhaustive: add a required property to `User` and this line fails to compile, so runtime validation cannot silently fall behind. A listed field must hold a value: `null` and `undefined` both count as missing. For that reason a required property whose type allows `null` (`middleName: string | null`) is the one kind you may leave out of the record — list it only if `null` should be rejected. Giving it the value `undefined` counts as leaving it out, which allows `middleName: strict ? true : undefined`. On a class builder, a getter or a `readonly` field may be left out as well: no setter sets them, and `build()` does not demand them. List a `readonly` field to have the runtime check require it. The **array form** is validated against your type but not checked for completeness — use it when you need nested dot-notation paths:

```typescript
super(data, {
	requiredFields: ["order.details.customerId", "order.details.shippingAddress.city"],
});
```

A path follows nested objects only. It stops at an array (a `readonly` array or tuple is followed, as before: `"lines.0.sku"`), at a built-in value such as `Date`, `Map`, `Set` or a typed array, and at a type it already passed through — for a self-referencing `interface Category { parent?: Category }`, `"parent"` is a valid path and `"parent.name"` is not.

> Deriving the list from the type alone is not possible — types are erased before runtime, so the keys must exist as a value somewhere.

On a class builder, a required field the builder did not set counts as set when the class supplies it, through a field initializer (`status = "open"`) or its constructor. The builder then constructs the class and looks the field up on the instance before it reports the field as missing. If the constructor throws while a required field is not set, the build reports the missing fields in a `CeriosBuilderError` whose `cause` is the constructor's error.

### Dynamic requirements: `setRequiredFields()`

When the list depends on data you only have at runtime:

```typescript
const builder = employee.isContractor
	? base.setRequiredFields(["id", "name", "contractEndDate"])
	: base.setRequiredFields(["id", "name", "employeeId"]);
```

`setRequiredFields()` **replaces** the instance list — the last call wins, so pass one complete list per call. It is copy-on-write like every other builder method.

### Custom validators

Validators receive the partial object and return `true` (pass), `false` (generic failure), or a `string` (failure with message):

```typescript
const user = UserBuilder.create()
	.id("1")
	.name("Bob")
	.email("bob@example.com")
	.asAdmin()
	.addValidator((obj) => (obj.age ?? 18) >= 18 || "User must be at least 18 years old")
	.addValidator((obj) => obj.email?.includes("@") || "Invalid email format")
	.build();
```

- Validators run on `build()`, `buildWithoutCompileTimeValidation()`, and the frozen/sealed variants; `buildUnsafe()` and `buildPartial()` skip them.
- Every validator runs; all failure messages are joined into a single error.
- A validator returning `false` is identified by index and function name (the index counts every validator added to the builder, in order); returning `undefined` (a forgotten `return`) or an empty string is treated as a failure, not a pass.
- Prefer returning a message string over `false`: the message then says what is wrong instead of only which validator failed.
- A validator that throws counts as a failed validator. The build throws a `CeriosBuilderError` whose message names the validator and what it threw (`Validator #0 (hasEmail) threw: Cannot read properties of undefined`), with the thrown error as its `cause`, and the other validators still run. The usual cause is reading a property of a value that was never set, so read optional values defensively (`obj.email?.includes("@")`) and return a message for a failed check: the error then says what is wrong.

#### Validating the built instance: `addInstanceValidator()`

On a class builder, an `addValidator()` validator runs before the class is instantiated. It receives the values collected so far, so it cannot call a method, read a getter, or see anything the constructor derives. Its parameter is typed accordingly, as `Partial<DataPropertiesOnly<Order>>`: the data properties, without the methods. `addInstanceValidator()` adds a validator that runs afterwards, on the instance the build method is about to return:

```typescript
class Order {
	lines!: OrderLine[];
	discount!: number;

	constructor(data?: Partial<Order>) {
		if (data) Object.assign(this, data);
	}

	get total(): number {
		return this.lines.reduce((sum, line) => sum + line.price, 0) - this.discount;
	}
}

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

- It returns the same as any validator: `true`, `false`, or a message.
- It runs in the same build variants, after the required-field check and the `addValidator()` validators have passed. If one of those fails, the instance validators do not run. The class is not instantiated either, unless a runtime required field was not set on the builder: then the class is constructed first, to see whether it supplies the value.
- It runs before `buildFrozen()`, `buildDeepFrozen()`, `buildSealed()` and `buildDeepSealed()` freeze or seal the result.
- Class builders only. A plain-object builder has no instance; its `addValidator()` already sees the whole object.

### Handling errors: `CeriosBuilderError`

Every error the builders raise is a `CeriosBuilderError`. It extends `Error`, and carries the failure as data. Two errors are not the builder's own and pass through unchanged: one thrown by the class constructor or `construct` (it becomes the `cause` of the missing-fields error when a required field was not set), and the `TypeError` of a builder method called without its builder (`const { build } = builder; build()`).

```typescript
import { CeriosBuilderError } from "@cerios/cerios-builder";

try {
	builder.build();
} catch (error) {
	if (error instanceof CeriosBuilderError) {
		error.code; // e.g. "MISSING_REQUIRED_FIELDS"
		error.missingFields; // e.g. ["email", "role"] - empty if a validator failed instead
		error.validationErrors; // e.g. ["Age must be 18 or older"] - empty if fields were missing
	}
}
```

`code` names the kind of failure (its type is the exported `CeriosBuilderErrorCode`):

| `code`                             | Thrown when                                                                                                                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"MISSING_REQUIRED_FIELDS"`        | a configured required field is not set; `missingFields` lists them                                                                                                                                                  |
| `"VALIDATION_FAILED"`              | a validator did not return `true`; `validationErrors` lists the messages                                                                                                                                            |
| `"INVALID_OPTIONS"`                | the builder or `CeriosClassAutoBuilder` was given an argument it does not accept: an unknown option, a validator that is not a function, something other than a class (`undefined` usually means a circular import) |
| `"UNSAFE_PROPERTY_KEY"`            | a key such as `__proto__` was set, which would change the object's prototype; also an own `__proto__` key in a class builder's seed data or `from()` input, as `JSON.parse` makes                                   |
| `"READ_ONLY_ACCESSOR"`             | a value was set for a class's getter-only accessor                                                                                                                                                                  |
| `"REQUIRED_FIELDS_NOT_CONFIGURED"` | `clearOptionalProperties()` was called on a builder without configured `requiredFields`                                                                                                                             |
| `"BUILDER_SERIALIZED"`             | a builder was passed to `JSON.stringify`, which usually means a `.build()` is missing                                                                                                                               |

The `instanceof` check is also what makes this compile under `useUnknownInCatchVariables`.

## 🛠️ Build Methods

| Method                                | Compile-Time Check | Runtime Check | Use Case               |
| ------------------------------------- | ------------------ | ------------- | ---------------------- |
| `build()`                             | ✅                 | ✅            | Production code        |
| `buildWithoutRuntimeValidation()`     | ✅                 | ❌            | Performance-critical   |
| `buildWithoutCompileTimeValidation()` | ❌                 | ✅            | External/dynamic data  |
| `buildUnsafe()`                       | ❌                 | ❌            | Trusted scenarios only |
| `buildPartial()`                      | ❌                 | ❌            | Incomplete objects     |

When a compile-time-checked variant is called too early, the error ends with the properties that are still missing:

```text
The 'this' context of type 'BuilderWithProperty<UserBuilder, User, "id">' is not assignable to method's 'this' of type 'MissingRequiredProperties<"name" | "role">'.
```

Set the listed properties and the call compiles. See [Understanding Error Messages](#-understanding-error-messages) for every message and how to fix it.

```typescript
// Runtime-only validation is useful when building from external data:
function buildFromApi(data: Record<string, unknown>): User {
	let builder = UserBuilder.create();
	if (typeof data.id === "string") builder = builder.id(data.id);
	// ...
	return builder.buildWithoutCompileTimeValidation(); // throws CeriosBuilderError if incomplete
}
```

### Immutable results

`build()` also comes in frozen and sealed versions, with the same compile-time and runtime checks:

| Method              | Modify Top-Level | Modify Nested | Add/Delete Properties | Returns           |
| ------------------- | ---------------- | ------------- | --------------------- | ----------------- |
| `buildFrozen()`     | ❌               | ✅            | ❌ (top level)        | `Readonly<T>`     |
| `buildDeepFrozen()` | ❌               | ❌            | ❌ (all levels)       | `DeepReadonly<T>` |
| `buildSealed()`     | ✅               | ✅            | ❌ (top level)        | `T`               |
| `buildDeepSealed()` | ✅               | ✅            | ❌ (all levels)       | `T`               |

Use **deep frozen** for configuration objects and snapshots, **deep sealed** for fixed schemas with mutable values, and the shallow variants when nested objects should stay flexible. All of them validate first and return a fresh copy — the builder itself is never frozen.

The deep variants reach every nested object, including the keys and values of a `Map` and the values of a `Set`. Two things JavaScript itself does not allow to be frozen or sealed: the entries of a `Map` or `Set` (`map.set()` and `set.add()` keep working on a frozen collection), and typed arrays such as `Buffer` or `Uint8Array`, which are left as they are. A value the builder shares instead of copying (see [Seeding, Cloning, and Removing](#-seeding-cloning-and-removing)) is left as it is too: you still hold the same object, and an `AbortController`, for one, stops working when its `AbortSignal` is frozen.

## 💬 Understanding Error Messages

Errors come in two kinds: **in your editor**, while you write the code, and **when the code runs**. Here is what each one means and how to fix it.

### In your editor

**`MissingRequiredProperties<...>`: some required properties are not set yet**

```text
The 'this' context of type 'BuilderWithProperty<UserBuilder, User, "id">' is not assignable to method's 'this' of type 'MissingRequiredProperties<"name" | "role">'.
```

Read it from the end: `"name" | "role"` are the properties still missing. The start of the message is the builder you called `build()` on. `BuilderWithProperty<UserBuilder, User, "id">` means "a `UserBuilder` with `id` set".

- **Fix:** set the listed properties first: `.name("Alice").role("admin").build()`.
- **Want an incomplete object on purpose** (a negative test)? Use `buildUnsafe()` or `buildPartial()`. They skip the check.

**A property you removed with `removeRequiredProperty` is listed**

After `removeRequiredProperty("name")`, the checked build methods stay unavailable on that builder, even if you set `name` again. Builders never change, so build from the builder you had _before_ the removal, or use `buildUnsafe()` to get the incomplete object. See [Seeding, Cloning, and Removing](#-seeding-cloning-and-removing).

**`RequiredPropertiesNotSet<...>`: `build()` inside your own builder method**

```text
The 'this' context of type 'this' is not assignable to method's 'this' of type 'RequiredPropertiesNotSet<"id" | "name" | "role", this, ...>'.
```

Inside a method of your builder, TypeScript cannot know which properties the _caller_ already set, so it only counts the ones the method sets itself. The listed properties are all the required ones. Fix it in one of these ways:

```typescript
type User = { id: string; name: string; role: string };

class UserBuilder extends CeriosAutoBuilder<User>() {
	// 1. Set every required property in the method itself
	buildDefault(): User {
		return this.id("1").name("Default").role("user").build();
	}

	// 2. Or return the builder and let the caller build
	asAdmin() {
		return this.role("admin");
	}

	// 3. Or state what the caller must have set first (then the normal message names what is missing).
	//    Here `BuilderWith` is the type of the `this` parameter, not a return type: it names the class,
	//    because it describes the incoming builder.
	buildAsAdmin(this: BuilderWith<UserBuilder, "id" | "name">): User {
		return this.role("admin").build();
	}
}
```

### When the code runs

These are thrown as a [`CeriosBuilderError`](#handling-errors-ceriosbuildererror). Runtime checks only know about the required fields you configured (`requiredFields` / `setRequiredFields()`) and the validators you added, because types do not exist at run time.

**`Missing required fields: name, role. Please set these fields before calling build. ...`**

A configured required field was not set, or was set to `null` / `undefined`. Set it before building, or use `buildUnsafe()` / `buildPartial()` if the incomplete object is intended. `error.missingFields` lists the fields.

**`Validation failed: ...`**

One or more validators did not return `true`. A validator that returns a string shows that string. One that returns `false` is shown as `Validator #0 (isAdult) returned false`: return a message string instead so the error explains what is wrong. `error.validationErrors` lists one entry per failing validator.

## 🏗️ Composing Nested Objects

An auto setter always replaces a **whole root property**. Deep structures are composed from small builders, in two complementary ways.

### Nested builders: callback composition

To let callers build a nested object inline, add a method taking a callback typed with `BuilderComposerFromFactory<>`, for object and class builders alike. It infers the callback's input **and** its required output from the child factory: the callback gets a builder with the factory's defaults already counted as set, and it will not compile unless it returns a fully-set child builder.

```typescript
import { BuilderComposerFromFactory, BuilderWith, CeriosAutoBuilder } from "@cerios/cerios-builder";

class CustomerBuilder extends CeriosAutoBuilder<Customer>() {
	static create(): CustomerBuilder {
		return new CustomerBuilder({});
	}

	withAddress(
		fn: BuilderComposerFromFactory<typeof AddressBuilder.createWithDefaults>,
	): BuilderWith<this, "address", CustomerBuilder> {
		return this.address(fn(AddressBuilder.createWithDefaults()).build());
	}

	// Factory presets everything -> the callback can be optional
	withCompleteAddress(
		fn?: BuilderComposerFromFactory<typeof AddressBuilder.createComplete>,
	): BuilderWith<this, "address", CustomerBuilder> {
		const builder = AddressBuilder.createComplete();
		return this.address(fn ? fn(builder).build() : builder.build());
	}
}

const customer = CustomerBuilder.create()
	.id("1")
	.name("Alice")
	.withAddress((address) => address.street("Main St").city("Rotterdam")) // `country` already defaulted
	.build();

// Compile errors you get for free:
CustomerBuilder.create().withAddress((address) => address.street("Main St")); // city not set
CustomerBuilder.create().withAddress(() => ContactBuilder.create().email("a@b.c")); // wrong target type
```

Give the composer method a distinct name (`withAddress`) and let it delegate to the auto setter (`this.address(...)`) — that keeps the generated setter available to do the actual work.

### The Director Pattern

For deep structures, give each level its own builder and put the assembly recipe in a **director**:

```typescript
type OrderRequest = { order: { details?: OrderDetails } };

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

	// Callers can customise one level without the director losing control of the recipe:
	static orderShippedTo(
		input: { customerId: string; totalAmount: number },
		composeAddress: BuilderComposerFromFactory<typeof AddressBuilder.createDomestic>,
	): OrderRequest {
		const shippingAddress = composeAddress(AddressBuilder.createDomestic()).build();
		// ... assemble as above
	}
}

const order = OrderRequestDirector.standardOrder({
	customerId: "CUST-001",
	totalAmount: 299.99,
	street: "123 Main St",
	city: "New York",
});
```

Why this beats dot-path writing into one big object:

- every level is compile-time checked by its own builder — a missing `city` is a compile error, not a runtime surprise;
- each child builder is reusable on its own and in other directors;
- the director gives the recipe a name (`standardOrder`) instead of scattering path strings.

The runnable version lives in [tests/cerios-auto-builder/cerios-auto-builder-director.test.ts](tests/cerios-auto-builder/cerios-auto-builder-director.test.ts).

## 🔧 Seeding, Cloning, and Removing

```typescript
// Seed from an existing object or instance (deep-cloned; immediately buildable):
const updated = UserBuilder.from(existingUser).name("Renamed").build();

// Independent copy of a builder in progress:
const fork = builder.clone();

// Remove optional properties:
builder.removeOptionalProperty("age"); // one optional key
builder.clearOptionalProperties(); // everything except the configured requiredFields

// Remove a required property - e.g. to build an invalid object for a negative test:
const withoutName = UserBuilder.from(existingUser).removeRequiredProperty("name").buildUnsafe();
```

Everything is copy-on-write: each call returns a new builder, and builders never share mutable state with each other, with the objects they build, or with the values they are given. A builder takes its own copy of a value passed to a setter and of the seed passed to its constructor, so changing the original afterwards has no effect on the builder. A validator receives a copy as well.

Values are deep-copied: plain objects, arrays, class instances, `Date`, `RegExp`, `Map`, `Set`, `Error`, `URL`, `URLSearchParams` and binary data (`Buffer`, typed arrays, `DataView`, `ArrayBuffer`). A value that cannot be copied — a `Promise`, `WeakMap`, `WeakSet`, `WeakRef`, `Blob`, `FormData`, `Headers`, `Request`, `Response`, an abort controller or signal, a stream — is passed through as it is, so the builder and the built object share it. A class that extends a built-in (`class Stack extends Array`, or one that extends `Map`, `Set`, `Date`, `RegExp` or `URL`) keeps its class and the fields it adds to itself, and an array keeps its holes. A subclass of `DataView`, of a typed array or of `ArrayBuffer` keeps its class and fields too. As for any class, the constructor is not called and `#private` fields are not copied; give such a class a [`builderClone`](#classes-the-builder-cannot-copy-builderclone) method. The one exception is a class that extends a typed array or `ArrayBuffer`: JavaScript copies binary data through the value's own constructor, so the copy's `#private` fields hold the values the constructor gives them. JavaScript lists a typed array's fields only together with all of its items, so copying a typed-array subclass takes time in proportion to its length (tens of milliseconds for a million items); a `builderClone` method avoids that.

`clearOptionalProperties()` keeps the properties listed in the builder's [runtime `requiredFields`](#-required-fields-and-validators) and removes the rest. Types do not exist at runtime, so that list is the only way the builder can tell which properties are required: **without configured `requiredFields` it throws** a `CeriosBuilderError` with code `REQUIRED_FIELDS_NOT_CONFIGURED`. Configure them in the record form (`requiredFields: { id: true, name: true }`), which the compiler checks against the type, so the list cannot fall behind. To clear every property, configure an empty list: `requiredFields: []`.

After `removeRequiredProperty`, the compile-time-checked variants (`build()`, `buildFrozen()`, …) no longer compile on that builder — their error lists the removed property. Use `buildUnsafe()` or `buildPartial()` to get the incomplete object. Setting the property again on that same builder does not lift this (the compile-time tracking cannot forget a removal); since builders are immutable, build from the builder you had before the removal instead.

### Classes the builder cannot copy: `builderClone`

A class instance is copied by creating an object with the same prototype and copying its fields. That does not work for a class that keeps its state where a field copy cannot reach — in `#private` fields, in a closure, in a `WeakMap`. The copy has no such state, and its methods throw:

```typescript
class Money {
	#cents: number;
	constructor(cents: number) {
		this.#cents = cents;
	}
	get cents(): number {
		return this.#cents;
	}
}

InvoiceBuilder.create().total(new Money(500)).build().total.cents;
// TypeError: Cannot read private member #cents from an object whose class did not declare it
```

The builder cannot detect such a class, so the class tells the builder how to copy it. Give it a method under the exported `builderClone` symbol; the builder calls that instead of copying field by field:

```typescript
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

InvoiceBuilder.create().total(new Money(500)).build().total.cents; // 500
```

The method is used everywhere the builder copies a value: setters, seed data, `from()`, `clone()`, `buildPartial()` and every build variant. Return a new, independent instance — or `this` for a class that is safe to share. An instance returned as `this` is the same object for the builder, for you and for everything built from it, so `buildDeepFrozen()` and `buildDeepSealed()` leave it alone. `Builder.from(instance)` and `new Builder(instance)` use the method too; when it returns `this`, the builder copies the instance field by field instead, so it never builds from or freezes your instance. The method has to return an object; any other result is ignored, and the value is copied field by field. TypeScript's `private` keyword needs none of this: such fields are ordinary properties at runtime and are copied as usual.

### Removing in a custom method

To wrap a removal in a custom method with an explicit return type, use `BuilderWithout<>`, for object and class builders alike, the counterpart of [`BuilderWith<>`](#return-types). It takes the same arguments: `this`, the **keys the method removes**, and the builder class for autocomplete:

```typescript
class UserBuilder extends CeriosAutoBuilder<User>() {
	withoutName(): BuilderWithout<this, "name", UserBuilder> {
		return this.removeRequiredProperty("name");
	}

	withoutNameAndAge(): BuilderWithout<this, "name" | "age", UserBuilder> {
		return this.removeOptionalProperty("age").removeRequiredProperty("name");
	}
}

UserBuilder.from(validUser).withoutName().buildUnsafe(); // build() would not compile: name was removed
```

List required and optional keys alike. A removed required key keeps `build()` unavailable, exactly like `removeRequiredProperty`. A removed optional key changes nothing at the type level, exactly like `removeOptionalProperty`.

A method that chains several required removals, `this.removeRequiredProperty("id").removeRequiredProperty("name")`, matches `BuilderWithout<this, "id" | "name", UserBuilder>`, and the build error on its result names both. Annotate such a method: without the annotation, the inferred type inside the class body keeps only the last removal, so `build()` stays blocked but its error names only `name`.

In a [base-builder function](#sharing-custom-methods-the-base-builder-function), leave the class off, as with `BuilderWith`: `BuilderWithout<this, "postId">` around `this.removeRequiredProperty("postId")`. The removal counts against every derived builder's build gate. `removeOptionalProperty()` is not available there (see the base-builder function section).

## 🧪 Testing Integration

Auto builders shine for test fixtures — defaults in factories, variation in the test:

```typescript
class ProductBuilder extends CeriosAutoBuilder<Product>() {
	static create(): ProductBuilder {
		return new ProductBuilder({});
	}

	static createValid(): BuilderWith<ProductBuilder> {
		return ProductBuilder.create().name("Widget").price(9.99).category("Tools");
	}

	asFree(): BuilderWith<this, "price", ProductBuilder> {
		return this.price(0);
	}
}

test("free products skip payment", () => {
	const product = ProductBuilder.createValid().asFree().build();
	expect(paymentRequired(product)).toBe(false);
});
```

### A forgotten `.build()`

A builder shows the values set so far under a symbol-keyed property, so test frameworks and `console.log` see them. A builder where a built value belongs fails loudly instead of passing by accident:

- `toEqual`, `toStrictEqual` and `assert.deepStrictEqual` tell builders apart by their values, and a builder never equals a plain object. `toMatchObject` and `toContainEqual` with a builder in the expected value match only an equal builder.
- A builder passed to a setter, or among the seed data, stays that builder in what is built, values and all. `JSON.stringify` of the built object then throws `BUILDER_SERIALIZED`, and `buildDeepFrozen()` leaves the builder unfrozen.
- `console.log(builder)` prints `ProductBuilder { Symbol(values set so far): { name: 'Widget', price: 9.99 } }`.

The values are for reading only: the object is frozen, and changing it would not change the builder.

## ⚠️ Limitations

- A required class data property whose type is a function (`onChange: (x: number) => void`) is treated like a method and gets no setter — there's no reliable way to distinguish it from a method at the type level. An optional or nullable one (`onChange?: (x: number) => void`, `| null`) is not a pure function type and gets a setter.
- A custom method cannot have the same name as a property; use a distinct name that delegates to the generated setter (see [Method names](#method-names)).
- Inside a **generic** base builder (e.g. `class Base<T extends Shape> extends ...`), the compile-time gate cannot resolve until `T` is concrete — the same rule as for hand-written builders. To share logic across derived types, use a [base-builder function](#sharing-custom-methods-the-base-builder-function) instead.
- **`readonly` object properties keep their setters, `readonly` class fields do not.** For a plain object type there is no constructor — the builder _is_ the construction (the same reason an object literal may initialize a `readonly id`), so `CeriosAutoBuilder` generates a working setter and the built object stays `readonly`-typed. A **class** owns its `readonly` fields through its own constructor, so `CeriosClassAutoBuilder` generates no setter for them and the build gate doesn't demand them — seed them with `new Builder({ id: "1" })` or `Builder.from(instance)` instead, or enforce a genuinely required one with runtime `requiredFields`.
- **Getter-only class accessors** (`get displayName() { ... }`) are computed by the class. Because a getter without a setter is `readonly` at the type level, no setter is generated — the misuse is a **compile error**. A runtime guard also throws a clear `CeriosBuilderError` naming the accessor, for untyped access (types are erased at runtime, so the proxy cannot see `readonly`) and for seed data. A builder with [`construct`](#making-the-instance-yourself-construct) accepts a getter's value in the seed data, since nothing is assigned to its instance. Accessors with both a getter and a setter are writable and get a setter as normal.
- **Symbol-keyed properties get no setter.** The builder forwards every symbol to itself, so that `Symbol.iterator`, `Symbol.toPrimitive` and the like keep working, and cannot tell those apart from a symbol that is a property of your type. Their values are carried through wherever the builder copies data — nested values passed to a setter, seed data, `from()`, `clone()` and every build — and `setProperty(key, value)` sets a top-level one, counting toward the compile-time check like a setter.
- **Builder subclass fields are carried by reference** across the copy-on-write forks every setter creates: a `Map` or array field on your builder class is shared between all forks and clones. Only the target data is deep-cloned — keep per-fork state in the target data, not in builder fields.
- **A `#private` field or an arrow-function field on a builder subclass breaks after the first setter.** Each setter returns a fork, which is a different object: reading a `#private` field on it throws a `TypeError` (`Cannot read private member`), and an arrow-function field (`snapshot = () => this.buildPartial()`) still sees the builder it was created on. Use ordinary fields and methods.
- **Two type-only members, `~target` and `~settable`, show up at the end of a builder's completion list.** They record the type being built and the properties a setter can set, for `BuilderWith` and the other helper types, and do not exist at run time. Their keys are strings rather than symbols so that `declaration: true` (project references, a published library) can write any builder type into a declaration file, including the [base-builder function](#sharing-custom-methods-the-base-builder-function) pattern.
- **`Prop`-suffixed setters** (for properties named after a builder member, like `buildProp`) are not linked to the property declaration, so Ctrl+Click on them does not open the property. All other setters are linked.
- **A property literally named `<builder member>Prop`** (`buildProp`, `cloneProp`, `thenProp`, …) gets no setter. That name is taken by the `Prop`-suffixed setter of the property `build`, `clone` or `then`, and generating both would be ambiguous. Set it with `setProperty("buildProp", value)`, which counts toward the compile-time check like a setter.
- **A union type as the target only gets setters for the keys every member has.** For `type Shape = { kind: "circle"; radius: number } | { kind: "square"; side: number }`, the builder has a `kind` setter and nothing else, and `build()` cannot pass the compile-time check (its error mentions a `this` of type `never`). Write one builder per member — `CeriosAutoBuilder<Circle>()` and `CeriosAutoBuilder<Square>()` — and let each `build()` return its own member of the union.
- **Validators on a class builder receive the collected values, not an instance.** They run before the class is instantiated, so `person instanceof Person` is `false`, and getters and anything the constructor derives are not there. The parameter type (`Partial<DataPropertiesOnly<Person>>`) leaves out the methods, but still lists getters, which TypeScript cannot tell apart from fields. Use [`addInstanceValidator()`](#validating-the-built-instance-addinstancevalidator) for a check that needs the instance.
- **A class field with a default value still has to be set** to pass the compile-time check. `status: string = "open"` and `status!: string` are the same type, so the builder cannot know the class supplies the value. The default is still applied when you skip the setter and call `buildUnsafe()`; the usual answer is a factory that sets it (`static createWithDefaults(): BuilderWith<TicketBuilder, "status">`). A runtime `requiredFields` entry does count the default: see [Required Fields](#-required-fields-and-validators).
- **A class that keeps state in `#private` fields, a closure or a `WeakMap`** cannot be copied field by field, and the builder cannot detect that. Give it a [`builderClone`](#classes-the-builder-cannot-copy-builderclone) method.
- **A custom method that calls another custom method loses what the first one set**, unless the called method has a generic `this` parameter. See [A custom method that calls another custom method](#a-custom-method-that-calls-another-custom-method).
- **`expect(builder).toEqual(expect.any(ProductBuilder))` fails.** A builder answers test frameworks as a matcher that matches only an equal builder (see [A forgotten `.build()`](#a-forgotten-build)). When both values are matchers, Vitest, Jest and Playwright call neither and compare the two structurally. Use `expect(builder).toBeInstanceOf(ProductBuilder)`.

## ⬆️ Upgrading from 1.x

2.0 removes what 1.x deprecated and changes a few behaviours. **[MIGRATION.md](MIGRATION.md)** lists every breaking change with what to do, an upgrade checklist, the other behaviour changes you might notice, and what is new. In short:

The compiler reports these:

- `CeriosBuilder` and `CeriosClassBuilder`, the hand-written builder base classes, are no longer exported. Extend `CeriosAutoBuilder<T>()` or `CeriosClassAutoBuilder(Class)` instead.
- The helper types that only served the hand-written builders (`BuilderStep`, `BuilderPreset`, `BuilderComposer`, `BuildGate`, `RequiredFieldsTemplate`, `CeriosBrand`, `BuilderType`, their `Class` variants, `InternalBuilderStep` and `InternalClassBuilderStep`) are removed.
- TypeScript 5.4 or later is required.
- A class builder's `addValidator()` validator is typed `Partial<DataPropertiesOnly<Person>>`, without the class's methods, which it never received.
- A property named like one of the builder's 1.x internal members (`snapshot`, `instantiate`, `_actual`, ...) gets a setter under its own name instead of `<name>Prop`. A property named `asymmetricMatch` or `addInstanceValidator` now gets `<name>Prop`.
- Required-field paths stop at built-in values, at a type they already passed through, and at 12 levels: `"createdAt.getTime"` no longer compiles. A path into a read-only array names its elements (`"lines.0"`), not its methods (`"lines.map"`).
- The `Class` variants of the helper types are removed: use `BuilderWith`, `BuilderComposerFromFactory` and `InternalBuilderBrand` instead of `ClassBuilderWith`, `ClassBuilderComposerFromFactory` and `InternalClassBrand`. They work on class builders, with the same type arguments.

These only show when the code runs:

- `static requiredTemplate` and `static requiredDataProperties` throw a `CeriosBuilderError` when the builder is constructed. Pass the fields to the constructor: `super(data, { requiredFields: [...] })`. So do the internal constructor shapes, and a second argument to `CeriosClassAutoBuilder` that is not an options object.
- A validator that throws is reported as a failed validation, in a `CeriosBuilderError` whose `cause` is the thrown error.
- `clearOptionalProperties()` throws when the builder has no configured `requiredFields`, instead of removing every property.
- `JSON.stringify(builder)` throws a `CeriosBuilderError` (`BUILDER_SERIALIZED`) instead of serialising the builder's internal fields: a builder in a request body or log line is a forgotten `.build()`.
- A class builder's runtime `requiredFields` count a value the class supplies itself, such as a field initializer.
- A builder has no internal fields at run time (`(builder as any)._actual`); use `buildPartial()`.
- Node.js 20 or later is required (`engines` in `package.json`).
- Builders with different values are no longer deep-equal in `toEqual` and `assert.deepStrictEqual`, and `expect(builder).toEqual(expect.any(ProductBuilder))` fails; use `toBeInstanceOf`.

## 📚 API Reference

### Factories

- `CeriosAutoBuilder<T>()` — returns an abstract base class with an auto setter per property of `T`.
- `CeriosClassAutoBuilder(Class, options?)` — the same for a class; building instantiates `Class`. Returns the same (memoised) base class for the same `Class` (and the same `construct` function), so `instanceof` works across calls. The one option, `construct`, makes the instance yourself; see [Making the instance yourself](#making-the-instance-yourself-construct).

### Constructor

Both auto builders share one constructor shape, with the options named by the exported `BuilderInit` type:

```typescript
new Builder(data?: Partial<T>, init?: BuilderInit<T, P, Data, Settable>)

type BuilderInit<T, P, Data = T, Settable = Data> = {
	requiredFields?: ReadonlyArray<P> | RequiredFieldsRecord<Data, Settable>;
	validators?: Array<(obj: Partial<Data>) => boolean | string>;
};
```

To name the options yourself, use `BuilderInit<User, Path<User>>` for `CeriosAutoBuilder<User>()` and `BuilderInit<Person, ClassPath<Person>, DataPropertiesOnly<Person>, WritableDataProperties<Person>>` for `CeriosClassAutoBuilder(Person)`. The class form takes data properties only, never methods, in both the required fields and the object its validators receive. Its last argument lets the record form leave out a getter or a `readonly` field, which no setter sets; without it the record has to list them.

### Instance methods

`setProperty()`, `build()`, `buildWithoutRuntimeValidation()`, `buildWithoutCompileTimeValidation()`, `buildUnsafe()`, `buildPartial()`, `buildFrozen()`, `buildDeepFrozen()`, `buildSealed()`, `buildDeepSealed()`, `addValidator()`, `addInstanceValidator()` (class builders), `setRequiredFields()`, `removeOptionalProperty()`, `removeRequiredProperty()`, `clearOptionalProperties()`, `clone()` — see the sections above.

### Statics

- `Builder.from(instance)` — seeds a new builder from an existing object/instance (deep-cloned), immediately buildable.

### Values

- `builderClone` — the symbol under which a class provides its own copy method; see [Classes the builder cannot copy](#classes-the-builder-cannot-copy-builderclone).
- `CeriosBuilderError` — the error every validating build variant throws; see [Handling errors](#handling-errors-ceriosbuildererror).

### Helper types

- `BuilderWith<B, S, KeysFrom>` — explicit return types for factories and custom methods of both auto builders; `B` is the builder returned (`this` in instance methods); `S` is the union of keys set, omit for "fully buildable"; `KeysFrom` is the builder class the keys are checked against and suggested from (defaults to `B`, pass the class when `B` is `this`). On a class builder, `S` names the data properties a setter can set (not a method, a getter or a `readonly` field), and omitting it means all of them.
- `BuilderWithout<B, S, KeysFrom>` — explicit return types for custom methods that remove properties; same arguments as `BuilderWith`, with `S` the union of keys removed (required). See [Removing in a custom method](#removing-in-a-custom-method).
- `MissingRequiredProperties<K>` — the type the build error names when the required properties `K` are not set.
- `RequiredPropertiesNotSet<Keys, Self, RequiredBrand>` — the type the build error names when `build()` is called on `this` inside a builder's own method; see [Understanding Error Messages](#-understanding-error-messages).
- `RemovedRequiredProperties<K>` — the marker `removeRequiredProperty` adds; it keeps the compile-time-checked build variants unavailable.
- `AutoBuilderBase<TBase>` / `ClassAutoBuilderBase<TBase>` — constraint for [base-builder functions](#sharing-custom-methods-the-base-builder-function) sharing logic across derived types. These stay two types, like `AutoBuilderApi` / `ClassAutoBuilderApi` and the other pairs below: they take the type being built rather than a builder, and a class type cannot be told apart from an object type.
- `BuilderExtension<TBuilder, TShared>` — return type of a base-builder function; keeps the derived builder's setters and statics visible.
- `BuilderComposerFromFactory<F>` — callback type for nested-builder composition, inferred from a factory of either auto builder.
- `BuilderInit<T, P, Data, Settable>` — the named `{ requiredFields?, validators? }` constructor-options type both auto builders accept: `BuilderInit<T, Path<T>>` for object builders, `BuilderInit<T, ClassPath<T>, DataPropertiesOnly<T>, WritableDataProperties<T>>` for class builders.
- `AutoBuilderConstructor<T>` / `ClassAutoBuilderConstructor<T>` — the abstract constructor type a factory returns; name it when storing or passing a factory result.
- `AutoBuilderApi<T>` / `ClassAutoBuilderApi<T>` — the build/validate/clone instance API every auto builder exposes, without the generated setters.
- `AutoSetters<T>` / `ClassAutoSetters<T>` — the generated bare-name setters (one per property; the class variant covers **writable** data properties only — methods, getter-only accessors, and `readonly` fields are excluded).
- `DataPropertiesOnly<T>` — a class type with its methods stripped; the shape the class builders track and build from.
- `WritableDataProperties<T>` — the data properties of a class that a setter can set: no methods, getters or `readonly` fields. The keys class builders accept in `BuilderWith`, `BuilderWithout` and the removal methods, and what `build()` checks.
- `ClassConstructor<T>` — the constructor signature `CeriosClassAutoBuilder(Class)` accepts for a target class without the `construct` option.
- `ClassAutoBuilderOptions<T>` / `ClassConstructFunction<T>` — the options of `CeriosClassAutoBuilder` and the type of its `construct` function, `(data: Partial<DataPropertiesOnly<T>>) => T`.
- `InternalBuilderBrand<T>` — the brand behind `BuilderWith`: a builder with `InternalBuilderBrand<Pick<User, "id">>` has `id` set. Use `BuilderWith` for return types; name the brand only to intersect it yourself.
- `CeriosBuilderErrorCode` / `CeriosBuilderErrorOptions` — the type of `CeriosBuilderError`'s `code`, and of the optional fourth constructor argument `{ code, cause }`.
- `BuilderWithProperty<B, T, K>` — the type every generated setter returns, on both auto builders: builder `B` with property `K` set. It shows up in hovers and in the build error; don't write it yourself, use `BuilderWith`.
- `RequiredFieldsRecord<T, Settable>`, `Path<T>`, `ClassPath<T>`, `DeepReadonly<T>`, `OptionalKeys<T>`, `RequiredKeys<T>`, `WritableKeys<T>`.

The helper types 1.x deprecated were removed in 2.0; [MIGRATION.md](MIGRATION.md#10-removed-helper-types) names the replacement for each one.

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## 📄 License

MIT © Ronald Veth - Cerios

## 🔗 Links

- [GitHub Repository](https://github.com/CeriosTesting/cerios-builder)
- [Issue Tracker](https://github.com/CeriosTesting/cerios-builder/issues)
- [NPM Package](https://www.npmjs.com/package/@cerios/cerios-builder)
- [Migration Guide](MIGRATION.md)
