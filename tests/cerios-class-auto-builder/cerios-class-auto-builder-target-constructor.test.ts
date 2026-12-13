import { describe, expect, it } from "vitest";

import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

// The builder reads `constructor.length === 0` as "takes no data" and assigns every value
// afterwards. A parameter with a default value, a rest parameter and a subclass without a
// constructor of its own also have length 0, so what such a constructor derived is replaced by
// the raw value. This is documented in the README ("How the class constructor is used"),
// together with the workaround: declare the parameter without a default.

/** Derives a value, declared with a default parameter. */
class WithDefaultParameter {
	name: string;
	age?: number;

	constructor(data: Partial<WithDefaultParameter> = {}) {
		this.name = (data.name ?? "").toUpperCase();
		this.age = data.age;
	}
}

/** The same class, declared with an optional parameter. */
class WithOptionalParameter {
	name: string;
	age?: number;

	constructor(data?: Partial<WithOptionalParameter>) {
		this.name = (data?.name ?? "").toUpperCase();
		this.age = data?.age;
	}
}

/** Derives a value, declared with a rest parameter. */
class WithRestParameter {
	name?: string;

	constructor(...args: [data?: Partial<WithRestParameter>]) {
		const data = args[0] ?? {};
		this.name = data.name?.trim();
	}
}

/** Takes data, and has a field whose initializer gives a different value every time. */
class Ticket {
	id: string = Math.random().toString(36);
	createdAt: Date = new Date();
	title: string;

	constructor(data?: Partial<Ticket>) {
		this.title = data?.title ?? "";
	}
}

/** The same, with a default parameter. */
class TicketWithDefault {
	id: string = Math.random().toString(36);
	title: string;

	constructor(data: Partial<TicketWithDefault> = {}) {
		this.title = (data.title ?? "").trim();
	}
}

/** Reads a value only to check it, and stores nothing. */
class Checked {
	code!: string;

	constructor(data?: Partial<Checked>) {
		if (data?.code !== undefined && data.code.length > 10) {
			throw new Error("code too long");
		}
	}
}

/** Normalises its input in place before taking it over. */
class NormalisesInput {
	name!: string;

	constructor(data: Partial<NormalisesInput> = {}) {
		if (data.name !== undefined) {
			data.name = data.name.trim();
		}
		Object.assign(this, data);
	}
}

/** Freezes its input. */
class FreezesInput {
	name!: string;
	label = "default";

	constructor(data: Partial<FreezesInput> = {}) {
		Object.freeze(data);
		this.name = data.name ?? "";
	}
}

/** Keeps the object it was given. */
class KeepsInput {
	name!: string;
	raw?: Partial<KeepsInput>;

	constructor(data?: Partial<KeepsInput>) {
		this.raw = data;
		this.name = data?.name ?? "";
	}
}

/** Copies its input with structuredClone, which rejects a Proxy. */
class ClonesInput {
	name!: string;
	tags: string[] = [];

	constructor(data: Partial<ClonesInput> = {}) {
		Object.assign(this, structuredClone(data));
	}
}

class WithDefaultParameterBuilder extends CeriosClassAutoBuilder(WithDefaultParameter) {}
class WithOptionalParameterBuilder extends CeriosClassAutoBuilder(WithOptionalParameter) {}
class WithRestParameterBuilder extends CeriosClassAutoBuilder(WithRestParameter) {}
class TicketBuilder extends CeriosClassAutoBuilder(Ticket) {}
class TicketWithDefaultBuilder extends CeriosClassAutoBuilder(TicketWithDefault) {}
class CheckedBuilder extends CeriosClassAutoBuilder(Checked) {}
class NormalisesInputBuilder extends CeriosClassAutoBuilder(NormalisesInput) {}
class FreezesInputBuilder extends CeriosClassAutoBuilder(FreezesInput) {}
class KeepsInputBuilder extends CeriosClassAutoBuilder(KeepsInput) {}
class ClonesInputBuilder extends CeriosClassAutoBuilder(ClonesInput) {}

describe("CeriosClassAutoBuilder - how the target constructor declares its parameter", () => {
	/** Derives a value; has no constructor of its own, so its length is 0. */
	class Subclass extends WithOptionalParameter {}
	class SubclassBuilder extends CeriosClassAutoBuilder(Subclass) {}

	/** The same, with a constructor that declares the parameter and passes it on. */
	class SubclassWithConstructor extends WithOptionalParameter {
		constructor(data?: Partial<SubclassWithConstructor>) {
			super(data);
		}
	}
	class SubclassWithConstructorBuilder extends CeriosClassAutoBuilder(SubclassWithConstructor) {}

	it("keeps a derived value when the parameter is declared without a default", () => {
		const built = new WithOptionalParameterBuilder().name("alice").age(30).build();

		expect(built.name).toBe("ALICE");
		expect(built.age).toBe(30);
	});

	it("keeps it through every build variant", () => {
		const builder = new WithOptionalParameterBuilder().name("alice");

		expect(builder.buildUnsafe().name).toBe("ALICE");
		expect(builder.buildWithoutCompileTimeValidation().name).toBe("ALICE");
		expect(builder.buildFrozen().name).toBe("ALICE");
		expect(builder.buildDeepFrozen().name).toBe("ALICE");
		expect(builder.buildSealed().name).toBe("ALICE");
	});

	it("assigns the raw value over what a constructor with a default parameter derived, as documented", () => {
		const built = new WithDefaultParameterBuilder().name("alice").age(30).build();

		expect(built.name).toBe("alice");
		expect(built.age).toBe(30);
	});

	it("does the same for a rest parameter", () => {
		const built = new WithRestParameterBuilder().name("  alice  ").build();

		expect(built.name).toBe("  alice  ");
	});

	it("does the same for a subclass without a constructor of its own, and not for one with a declared parameter", () => {
		expect(new SubclassBuilder().name("alice").build().name).toBe("alice");
		expect(new SubclassWithConstructorBuilder().name("alice").build().name).toBe("ALICE");
	});
});

describe("CeriosClassAutoBuilder - values the target constructor never reads", () => {
	/** No constructor: the initializers give a different value on every construction. */
	class Stamp {
		id: string = Math.random().toString(36);
		createdAt: Date = new Date();
	}
	class StampBuilder extends CeriosClassAutoBuilder(Stamp) {}

	/** Declares its parameter, and reads `id` from it. */
	class TicketReadingId {
		id: string;
		title: string;

		constructor(data?: Partial<TicketReadingId>) {
			this.id = data?.id ?? Math.random().toString(36);
			this.title = data?.title ?? "";
		}
	}
	class TicketReadingIdBuilder extends CeriosClassAutoBuilder(TicketReadingId) {}

	it("assigns a value over an initializer that differs on every construction, for a class without a constructor", () => {
		const built = new StampBuilder().id("S-1").createdAt(new Date(0)).build();

		expect(built.id).toBe("S-1");
		expect(built.createdAt.getTime()).toBe(0);
	});

	it("keeps such an initializer's value, as before, when the constructor declares its parameter and never reads the property", () => {
		// Every value counts as read for such a constructor, and the initializer's value differs
		// from what the class gives without data, so it looks derived. See the README.
		const built = new TicketBuilder().id("T-1").createdAt(new Date(0)).title("Broken").build();

		expect(built.id).not.toBe("T-1");
		expect(built.title).toBe("Broken");
	});

	it("assigns the value when such a constructor reads the property", () => {
		const built = new TicketReadingIdBuilder().id("T-1").title("Broken").build();

		expect(built.id).toBe("T-1");
	});

	it("assigns every value for a constructor with a default parameter, a derived one included", () => {
		const built = new TicketWithDefaultBuilder().id("T-1").title("  Broken  ").build();

		expect(built.id).toBe("T-1");
		expect(built.title).toBe("  Broken  ");
	});

	it("leaves the initializer's value when the builder does not set the property", () => {
		const built = new TicketBuilder().title("Broken").buildUnsafe();

		expect(built.id).toEqual(expect.any(String));
		expect(built.id).not.toBe("");
	});

	it("assigns a value the constructor read but did not store", () => {
		const built = new CheckedBuilder().code("ABC").build();

		expect(built.code).toBe("ABC");
	});

	it("lets the constructor's own error through", () => {
		expect(() => new CheckedBuilder().code("ABCDEFGHIJKLMNOP").build()).toThrow("code too long");
	});

	it("assigns every value for a constructor that throws when called without data", () => {
		/** Rejects a missing argument, so the class has no defaults to compare with. */
		class Connection {
			host!: string;
			port!: number;

			constructor(data?: Partial<Connection>) {
				if (!data) {
					throw new Error("Connection requires data");
				}
				this.host = data.host ?? "localhost";
				this.port = 0;
			}
		}
		class ConnectionBuilder extends CeriosClassAutoBuilder(Connection) {}

		const built = new ConnectionBuilder().host("example.com").port(8080).build();

		expect(built.host).toBe("example.com");
		expect(built.port).toBe(8080);
	});
});

describe("CeriosClassAutoBuilder - what the target constructor may do with its input", () => {
	it("lets the constructor normalise its input in place", () => {
		const built = new NormalisesInputBuilder().name("  alice  ").build();

		expect(built.name).toBe("alice");
	});

	it("lets the constructor freeze its input", () => {
		const built = new FreezesInputBuilder().name("alice").label("custom").build();

		expect(built.name).toBe("alice");
		expect(built.label).toBe("custom");
	});

	it("hands the constructor an ordinary object to keep", () => {
		const built = new KeepsInputBuilder().name("alice").buildUnsafe();
		const descriptor = Object.getOwnPropertyDescriptor(built.raw, "name");

		expect(descriptor).toEqual({ value: "alice", writable: true, enumerable: true, configurable: true });
	});

	it("lets the constructor copy its input with structuredClone", () => {
		const built = new ClonesInputBuilder().name("alice").tags(["a"]).build();

		expect(built.name).toBe("alice");
		expect(built.tags).toEqual(["a"]);
	});

	it("does not change the builder's own state while building", () => {
		const builder = new NormalisesInputBuilder().name("  alice  ");

		builder.build();

		expect(builder.buildPartial()).toEqual({ name: "  alice  " });
		expect(Object.getOwnPropertyDescriptor(builder.buildPartial(), "name")).toHaveProperty("value");
	});
});

// The builder sees which values a constructor reads by handing it a Proxy of a private copy of
// the data. Everything but reading goes straight to the copy, so whatever the constructor does
// with it - freeze, seal, write, copy descriptors, keep it - behaves as with plain data, and the
// class is constructed exactly once.
describe("target constructor that keeps the data object", () => {
	/** The value-object pattern: the constructor freezes its props and keeps them. */
	class Money {
		static constructed = 0;
		readonly props: Readonly<Partial<Money>>;
		amount!: number;
		currency!: string;
		tags!: string[];

		constructor(data?: Partial<Money>) {
			Money.constructed++;
			this.props = Object.freeze(data ?? {});
		}
	}

	class MoneyBuilder extends CeriosClassAutoBuilder(Money) {}

	/** Copies the property descriptors of its data onto itself. */
	class Mirror {
		name!: string;
		nested!: { value: number };

		constructor(data?: Partial<Mirror>) {
			if (data) {
				Object.defineProperties(this, Object.getOwnPropertyDescriptors(data));
			}
		}
	}

	class MirrorBuilder extends CeriosClassAutoBuilder(Mirror) {}

	/** Copies the property descriptors of its data into an object of its own. */
	class Snapshot {
		readonly state: { name?: string; nested?: { value: number } };
		name!: string;
		nested!: { value: number };

		constructor(data?: Partial<Snapshot>) {
			this.state = Object.create(Object.prototype, Object.getOwnPropertyDescriptors(data ?? {})) as Snapshot["state"];
		}
	}

	class SnapshotBuilder extends CeriosClassAutoBuilder(Snapshot) {}

	/** Keeps the data without freezing it: the accessors can be turned back. */
	class Keeper {
		static constructed = 0;
		readonly props: Partial<Keeper>;
		name!: string;

		constructor(data: Partial<Keeper> = {}) {
			Keeper.constructed++;
			this.props = data;
		}
	}

	class KeeperBuilder extends CeriosClassAutoBuilder(Keeper) {}

	/** Freezes its data, and refuses to be constructed twice for the same id. */
	class Account {
		static readonly byId = new Map<number, Account>();
		readonly props: Readonly<Partial<Account>>;
		id!: number;

		constructor(data: Partial<Account> = {}) {
			if (data.id !== undefined) {
				if (Account.byId.has(data.id)) {
					throw new Error(`duplicate account id ${data.id}`);
				}
				Account.byId.set(data.id, this);
			}
			this.props = Object.freeze(data);
		}
	}

	class AccountBuilder extends CeriosClassAutoBuilder(Account) {}

	/** Freezes its data and derives a value from it. */
	class User {
		first: string;
		last: string;
		fullName: string;

		constructor(data: Partial<User> = {}) {
			Object.freeze(data);
			this.first = data.first ?? "";
			this.last = data.last ?? "";
			this.fullName = `${this.first} ${this.last}`;
		}
	}

	class UserBuilder extends CeriosClassAutoBuilder(User) {}

	/** Freezes its data only when asked to, and numbers its instances. */
	class Doc {
		static revisions = 0;
		readonly kept: Partial<Doc>;
		locked?: boolean;
		revision: number;

		constructor(data: Partial<Doc> = {}) {
			if (data.locked) {
				Object.freeze(data);
			}
			this.kept = data;
			this.revision = ++Doc.revisions;
		}
	}

	class DocBuilder extends CeriosClassAutoBuilder(Doc) {}

	function money(): Money {
		return new MoneyBuilder().amount(5).currency("EUR").tags(["a"]).build();
	}

	it("constructs the class once per build, plus once per class to learn its defaults", () => {
		money();
		Money.constructed = 0;

		money();
		money();

		expect(Money.constructed).toBe(2);
	});

	it("builds a class whose constructor registers the instance and rejects a second one", () => {
		const first = new AccountBuilder().id(1).build();
		const second = new AccountBuilder().id(2).build();

		expect(Account.byId.get(1)).toBe(first);
		expect(Account.byId.get(2)).toBe(second);
		expect(Account.byId.size).toBe(2);
	});

	it("keeps a frozen data object frozen: reads work, writes are refused", () => {
		const built = money();

		expect(Object.isFrozen(built.props)).toBe(true);
		expect(built.props).toEqual({ amount: 5, currency: "EUR", tags: ["a"] });
		expect({ ...built.props }).toEqual({ amount: 5, currency: "EUR", tags: ["a"] });
		expect(JSON.stringify(built.props)).toBe('{"amount":5,"currency":"EUR","tags":["a"]}');
		expect(() => {
			(built.props as Partial<Money>).amount = 99;
		}).toThrow(TypeError);
		expect(built.props.amount).toBe(5);
	});

	it("builds the same values as before for such a class", () => {
		const built = money();

		expect(built.amount).toBe(5);
		expect(built.currency).toBe("EUR");
		expect(built.tags).toEqual(["a"]);
	});

	it("deep-freezes the values inside a frozen data object", () => {
		const built = new MoneyBuilder().amount(5).currency("EUR").tags(["a"]).buildDeepFrozen();

		expect(Object.isFrozen(built.props.tags)).toBe(true);
		expect(() => (built.props.tags as string[]).push("b")).toThrow(TypeError);
	});

	it("still assigns a value the constructor never read, and keeps one it derived", () => {
		const overridden = new UserBuilder().first("A").last("B").fullName("Override").build();
		const derived = new UserBuilder().first("A").last("B").buildUnsafe();

		expect(overridden.fullName).toBe("Override");
		expect(derived.fullName).toBe("A B");
	});

	it("gives the same result whatever was built before", () => {
		const before = new DocBuilder().revision(999).build().revision;
		new DocBuilder().locked(true).revision(1).build();
		const after = new DocBuilder().revision(999).build().revision;

		expect(before).toBe(999);
		expect(after).toBe(999);
	});

	it("gives an instance that copied the descriptors plain properties, frozen all the way down", () => {
		const built = new MirrorBuilder().name("a").nested({ value: 1 }).buildDeepFrozen();

		expect(Object.getOwnPropertyDescriptor(built, "name")).toEqual({
			value: "a",
			writable: false,
			enumerable: true,
			configurable: false,
		});
		expect(Object.isFrozen(built.nested)).toBe(true);
		expect(() => {
			(built as Mirror).name = "changed";
		}).toThrow(TypeError);
	});

	it("keeps descriptors copied elsewhere readable, and read-only once deep-frozen", () => {
		const open = new SnapshotBuilder().name("a").nested({ value: 1 }).build();
		const frozen = new SnapshotBuilder().name("a").nested({ value: 1 }).buildDeepFrozen();

		open.state.name = "changed";
		expect(open.state.name).toBe("changed");
		expect(frozen.state.name).toBe("a");
		expect(Object.isFrozen(frozen.state.nested)).toBe(true);
		expect(() => {
			(frozen.state as { name?: string }).name = "changed";
		}).toThrow(TypeError);
		expect(frozen.state.name).toBe("a");
	});

	it("constructs once, with plain properties, when the data is kept but not frozen", () => {
		Keeper.constructed = 0;

		const built = new KeeperBuilder().name("a").build();

		expect(Keeper.constructed).toBe(1);
		expect(Object.getOwnPropertyDescriptor(built.props, "name")).toEqual({
			value: "a",
			writable: true,
			enumerable: true,
			configurable: true,
		});
		expect(built.name).toBe("a");
	});

	it("keeps the data object itself, with plain properties, when the constructor stores it as its own property", () => {
		const built = money();

		expect(Object.getOwnPropertyDescriptor(built.props, "amount")).toEqual({
			value: 5,
			writable: false,
			enumerable: true,
			configurable: false,
		});
		expect(structuredClone(built.props)).toEqual({ amount: 5, currency: "EUR", tags: ["a"] });
	});

	it("gives every descriptor copy its own value", () => {
		class Draft {
			readonly draft: { name?: string };
			readonly original: Readonly<{ name?: string }>;
			name!: string;

			constructor(data: Partial<Draft> = {}) {
				this.draft = Object.defineProperties({}, Object.getOwnPropertyDescriptors(data));
				this.original = Object.freeze(data);
			}
		}
		class DraftBuilder extends CeriosClassAutoBuilder(Draft) {}

		const built = new DraftBuilder().name("a").build();
		built.draft.name = "changed";

		expect(built.original.name).toBe("a");
		expect(built.draft.name).toBe("changed");
	});

	it("refuses a write through an object layered over frozen data", () => {
		class Layer {
			readonly base: Readonly<{ name?: string }>;
			readonly overlay: { name?: string };
			name!: string;

			constructor(data: Partial<Layer> = {}) {
				this.base = Object.freeze(data);
				this.overlay = Object.create(this.base) as { name?: string };
			}
		}
		class LayerBuilder extends CeriosClassAutoBuilder(Layer) {}

		const built = new LayerBuilder().name("a").build();

		expect(() => {
			built.overlay.name = "x";
		}).toThrow(TypeError);
		expect(built.base.name).toBe("a");
	});

	it("lets the class write to data it sealed, in the constructor and afterwards", () => {
		class Counter {
			readonly state: { count?: number };
			count!: number;

			constructor(data: Partial<Counter> = {}) {
				this.state = Object.seal(data);
			}

			increment(): number {
				this.state.count = (this.state.count ?? 0) + 1;
				return this.state.count;
			}
		}
		class CounterBuilder extends CeriosClassAutoBuilder(Counter) {}

		class Trimmed {
			name: string;

			constructor(data: Partial<Trimmed> = {}) {
				Object.seal(data);
				data.name = (data.name ?? "").trim();
				this.name = data.name;
			}
		}
		class TrimmedBuilder extends CeriosClassAutoBuilder(Trimmed) {}

		expect(new CounterBuilder().count(1).build().increment()).toBe(2);
		expect(new TrimmedBuilder().name(" x ").build().name).toBe("x");
	});

	it("leaves a deep-sealed descriptor copy writable", () => {
		const built = new SnapshotBuilder().name("a").nested({ value: 1 }).buildDeepSealed();

		(built.state as { name?: string }).name = "b";

		expect(built.state.name).toBe("b");
	});

	it("deep-freezes a value that is only reachable through a getter over a descriptor copy", () => {
		class Wrapped {
			readonly state: { inner?: { v: number } };

			constructor(data: { inner?: { v: number } } = {}) {
				this.state = Object.create(Object.prototype, Object.getOwnPropertyDescriptors(data)) as Wrapped["state"];
			}

			get inner(): { v: number } | undefined {
				return this.state.inner;
			}

			set inner(value: { v: number } | undefined) {
				this.state.inner = value;
			}
		}
		class WrappedBuilder extends CeriosClassAutoBuilder(Wrapped) {}

		const built = new WrappedBuilder().inner({ v: 1 }).buildDeepFrozen();

		expect(Object.isFrozen(built.inner)).toBe(true);
	});

	it("lets a write to frozen data be ignored in non-strict code, as JavaScript does", () => {
		// A function made with `new Function` is not strict: a write to a frozen property is
		// ignored there instead of throwing.
		// oxlint-disable-next-line typescript/no-implied-eval -- the only way to write non-strict code in a module
		const Legacy = new Function(
			"data",
			"data = data || {}; Object.freeze(data); data.name = 'ignored'; this.name = data.name;",
		) as new (data?: { name?: string }) => { name: string };
		class LegacyBuilder extends CeriosClassAutoBuilder(Legacy) {}

		expect(new LegacyBuilder().name("n").build().name).toBe("n");
	});
});

describe("target constructor that keeps the data object elsewhere, or copies it", () => {
	it("keeps the plain copy where the constructor stored it inside another value", () => {
		class History {
			readonly entries: Array<Partial<History>>;
			name!: string;

			constructor(data: Partial<History> = {}) {
				this.entries = [data];
			}
		}
		class HistoryBuilder extends CeriosClassAutoBuilder(History) {}

		const built = new HistoryBuilder().name("a").build();
		const [entry] = built.entries;

		expect(entry).toEqual({ name: "a" });
		expect(structuredClone(entry)).toEqual({ name: "a" });
	});

	it("constructs a class that copies its data with structuredClone once per build", () => {
		class Cloning {
			static constructed = 0;
			name!: string;

			constructor(data: Partial<Cloning> = {}) {
				Cloning.constructed++;
				Object.assign(this, structuredClone(data));
			}
		}
		class CloningBuilder extends CeriosClassAutoBuilder(Cloning) {}

		const first = new CloningBuilder().name("a").build();
		const afterFirst = Cloning.constructed;
		const second = new CloningBuilder().name("b").build();

		expect(first.name).toBe("a");
		expect(second.name).toBe("b");
		expect(afterFirst).toBe(1);
		expect(Cloning.constructed).toBe(2);
	});

	it("lets the constructor's own clone error through when the data itself cannot be cloned", () => {
		class Strict {
			callback?: () => void;

			constructor(data: Partial<Strict> = {}) {
				structuredClone(data);
			}
		}
		class StrictBuilder extends CeriosClassAutoBuilder(Strict) {}

		expect(() => new StrictBuilder().callback(() => undefined).build()).toThrow(/could not be cloned/);
		expect(new StrictBuilder().build()).toBeInstanceOf(Strict);
	});
});

describe("target constructor that declares its data parameter", () => {
	it("gets the plain copy, wherever it keeps it", () => {
		class Kept {
			static readonly registry = new WeakSet<object>();
			readonly #props: Partial<Kept>;
			readonly history: Array<Partial<Kept>>;
			name?: string;

			constructor(props?: Partial<Kept>) {
				this.#props = props ?? {};
				this.history = [this.#props];
				Kept.registry.add(this.#props);
				this.name = this.#props.name;
				Object.freeze(this);
			}

			snapshot(): Partial<Kept> {
				return structuredClone(this.#props);
			}

			isRegistered(): boolean {
				return Kept.registry.has(this.history[0]);
			}
		}
		class KeptBuilder extends CeriosClassAutoBuilder(Kept) {}

		const built = new KeptBuilder().name("n").build();

		expect(built.snapshot()).toEqual({ name: "n" });
		expect(structuredClone(built.history)).toEqual([{ name: "n" }]);
		expect(built.isRegistered()).toBe(true);
	});
});

describe("target constructor with a default parameter, in unusual shapes", () => {
	it("builds a class whose constructor returns an immutable proxy of itself", () => {
		class Immutable {
			props: Partial<Immutable>;
			name?: string;

			constructor(props: Partial<Immutable> = {}) {
				this.props = props;
				this.name = props.name;
				return new Proxy(this, {
					set(): boolean {
						throw new Error("immutable");
					},
					defineProperty(): boolean {
						throw new Error("immutable");
					},
				});
			}
		}
		class ImmutableBuilder extends CeriosClassAutoBuilder(Immutable) {}

		expect(new ImmutableBuilder().name("n").buildUnsafe().name).toBe("n");
	});

	it("keeps what a declared-parameter constructor derived through a getter of seeded class state", () => {
		class Contact {
			email?: string;

			get normalizedEmail(): string | undefined {
				return this.email?.toLowerCase();
			}
		}
		class Account {
			email?: string;

			constructor(data?: Partial<Account>) {
				// Seeded with a Contact, whose getter is on its prototype.
				this.email = Reflect.get(data ?? {}, "normalizedEmail") as string | undefined;
			}
		}
		class AccountBuilder extends CeriosClassAutoBuilder(Account) {}
		const contact = new Contact();
		contact.email = "A@B";

		const built = new AccountBuilder(contact).buildUnsafe();

		expect(built.email).toBe("a@b");
	});

	it("does not retry a constructor whose own error merely mentions cloning", () => {
		class Fussy {
			static constructed = 0;
			name?: string;

			constructor(data: Partial<Fussy> = {}) {
				Fussy.constructed++;
				if (data.name === "bad") {
					throw new Error("thing could not be cloned");
				}
			}
		}
		class FussyBuilder extends CeriosClassAutoBuilder(Fussy) {}
		Fussy.constructed = 0;

		expect(() => new FussyBuilder().name("bad").build()).toThrow("thing could not be cloned");
		expect(Fussy.constructed).toBe(1);
	});

	it("keeps a builder value over a changing initializer for a class that clones its data only sometimes", () => {
		let sequence = 0;
		class Audited {
			id: string = `gen-${++sequence}`;
			audit?: boolean;

			constructor(data: Partial<Audited> = {}) {
				if (data.audit) {
					structuredClone(data);
				}
			}
		}
		class AuditedBuilder extends CeriosClassAutoBuilder(Audited) {}

		const ids = [false, true, false].map((audit) => new AuditedBuilder().id("MINE").audit(audit).build().id);

		expect(ids).toEqual(["MINE", "MINE", "MINE"]);
	});
});
