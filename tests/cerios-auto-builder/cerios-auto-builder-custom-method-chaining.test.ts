import { describe, expect, it } from "vitest";

import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import type { BuilderWith } from "../../src/index";

// A custom method called from another custom method: TypeScript resolves the called method's
// `this` on the builder class, not on the branded `this` it is called on, so what the first call
// set is lost. A generic `this` parameter keeps it.

type User = { id: string; name: string };

class PolymorphicThisBuilder extends CeriosAutoBuilder<User>() {
	withId(): BuilderWith<this, "id", PolymorphicThisBuilder> {
		return this.id("1");
	}

	withName(): BuilderWith<this, "name", PolymorphicThisBuilder> {
		return this.name("n");
	}

	both(): BuilderWith<this, "id" | "name", PolymorphicThisBuilder> {
		// @ts-expect-error - withName() returns `this` with only "name": the "id" from withId() is lost
		return this.withId().withName();
	}
}

class UserBuilder extends CeriosAutoBuilder<User>() {
	withId<Self extends UserBuilder>(this: Self): BuilderWith<Self, "id", UserBuilder> {
		return this.id("1");
	}

	withName<Self extends UserBuilder>(this: Self): BuilderWith<Self, "name", UserBuilder> {
		return this.name("n");
	}

	both<Self extends UserBuilder>(this: Self): BuilderWith<Self, "id" | "name", UserBuilder> {
		return this.withId().withName();
	}
}

class Account {
	id!: string;
	name!: string;

	constructor(data?: Partial<Account>) {
		Object.assign(this, data);
	}
}

class AccountBuilder extends CeriosClassAutoBuilder(Account) {
	// oxlint-disable-next-line typescript/explicit-function-return-type -- locks the inferred form
	withId<Self extends AccountBuilder>(this: Self) {
		return this.id("1");
	}

	// oxlint-disable-next-line typescript/explicit-function-return-type -- locks the inferred form
	withName<Self extends AccountBuilder>(this: Self) {
		return this.name("n");
	}

	// oxlint-disable-next-line typescript/explicit-function-return-type -- locks the inferred form
	both() {
		return this.withId().withName();
	}
}

describe("a custom method that calls another custom method", () => {
	it("keeps what both set with a generic this parameter, on an object builder", () => {
		expect(new UserBuilder().both().build()).toEqual({ id: "1", name: "n" });
		expect(new UserBuilder().withName().withId().build()).toEqual({ id: "1", name: "n" });
	});

	it("keeps what both set with a generic this parameter, on a class builder", () => {
		const account = new AccountBuilder().both().build();

		expect(account).toBeInstanceOf(Account);
		expect(account).toEqual(Object.assign(new Account(), { id: "1", name: "n" }));
	});

	it("has the same runtime result with a polymorphic this, only the type loses the brand", () => {
		expect(new PolymorphicThisBuilder().both().buildPartial()).toEqual({ id: "1", name: "n" });
	});
});
