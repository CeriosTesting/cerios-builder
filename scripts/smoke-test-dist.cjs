// Exercises the built CommonJS bundle on the Node version running it. CI runs this on every
// Node version listed in package.json's "engines" range; `npm run build` must run first.
const assert = require("node:assert/strict");

const { CeriosAutoBuilder, CeriosClassAutoBuilder, CeriosBuilderError, builderClone } = require("../dist/index.cjs");

class UserBuilder extends CeriosAutoBuilder() {
	constructor(data) {
		super(data, { requiredFields: { id: true, name: true } });
	}
}

const user = new UserBuilder().id("1").name("Alice").tags(["a"]).build();
assert.deepEqual(user, { id: "1", name: "Alice", tags: ["a"] });

assert.throws(
	() => new UserBuilder().id("1").buildWithoutCompileTimeValidation(),
	(error) => error instanceof CeriosBuilderError && error.code === "MISSING_REQUIRED_FIELDS",
);

class Person {
	constructor(data) {
		this.createdAt = new Date(0);
		Object.assign(this, data);
	}

	greet() {
		return `Hi, ${this.name}`;
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {}

const person = new PersonBuilder().name("Bob").buildDeepFrozen();
assert.ok(person instanceof Person);
assert.equal(person.greet(), "Hi, Bob");
assert.ok(Object.isFrozen(person));
assert.equal(typeof builderClone, "symbol");

const bytes = new PersonBuilder()
	.name("C")
	.setProperty("bytes", new Uint8Array([1, 2]))
	.build().bytes;
assert.deepEqual([...bytes], [1, 2]);

console.log(`dist (CommonJS) works on Node ${process.version}`);
