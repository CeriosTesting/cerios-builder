import { describe, expect, it } from "vitest";

import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

// How the target class's constructor is declared must not change what `build()` returns.
// The builder used to read `constructor.length === 0` as "takes no data", but a parameter
// with a default value and a rest parameter also have length 0.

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
	it("keeps a derived value when the parameter has a default", () => {
		const built = new WithDefaultParameterBuilder().name("alice").age(30).build();

		expect(built.name).toBe("ALICE");
		expect(built.age).toBe(30);
	});

	it("gives the same result as the same class with an optional parameter", () => {
		const withDefault = new WithDefaultParameterBuilder().name("alice").age(30).build();
		const withOptional = new WithOptionalParameterBuilder().name("alice").age(30).build();

		expect([withDefault.name, withDefault.age]).toEqual([withOptional.name, withOptional.age]);
	});

	it("keeps a derived value when the constructor takes a rest parameter", () => {
		const built = new WithRestParameterBuilder().name("  alice  ").build();

		expect(built.name).toBe("alice");
	});

	it("keeps a derived value through every build variant", () => {
		const builder = new WithDefaultParameterBuilder().name("alice");

		expect(builder.buildUnsafe().name).toBe("ALICE");
		expect(builder.buildWithoutCompileTimeValidation().name).toBe("ALICE");
		expect(builder.buildFrozen().name).toBe("ALICE");
		expect(builder.buildDeepFrozen().name).toBe("ALICE");
		expect(builder.buildSealed().name).toBe("ALICE");
	});
});

describe("CeriosClassAutoBuilder - values the target constructor never reads", () => {
	it("assigns a value over an initializer that differs on every construction", () => {
		// `createdAt` is left to its initializer, so this is not a complete builder for the compiler.
		const built = new TicketBuilder().id("T-1").title("Broken").buildUnsafe();

		expect(built.id).toBe("T-1");
		expect(built.title).toBe("Broken");
		expect(built.createdAt).toBeInstanceOf(Date);
	});

	it("assigns a Date over a `new Date()` initializer", () => {
		const built = new TicketBuilder().createdAt(new Date(0)).title("Broken").id("T-1").build();

		expect(built.createdAt.getTime()).toBe(0);
	});

	it("does the same when the parameter has a default", () => {
		const built = new TicketWithDefaultBuilder().id("T-1").title("  Broken  ").build();

		expect(built.id).toBe("T-1");
		expect(built.title).toBe("Broken");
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

// The builder sees which values a constructor reads by putting accessors on the data object
// while the constructor runs, and takes them off again afterwards. A constructor that freezes
// or seals that object, or copies its property descriptors, makes some of them permanent.
// The class is still constructed exactly once, and what it built behaves as it did before.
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

	it("constructs the class exactly once per build, from the first build on", () => {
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
});
