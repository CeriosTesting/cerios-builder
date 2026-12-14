import { describe, expect, it } from "vitest";

import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

// A runtime required field that is not set on the builder is looked up on the instance before
// it is reported as missing, so a value the class supplies itself counts.

function captureError(fn: () => unknown): CeriosBuilderError {
	try {
		fn();
	} catch (error) {
		return error as CeriosBuilderError;
	}
	return expect.unreachable("should have thrown");
}

class Ticket {
	static constructed = 0;

	status: string = "open";
	title!: string;
	slug!: string;
	address: { city: string } = { city: "Utrecht" };
	assignee?: string;

	constructor(data?: Partial<Ticket>) {
		Ticket.constructed++;
		if (data) {
			Object.assign(this, data);
		}
		if (this.title !== undefined) {
			this.slug = this.title.toLowerCase();
		}
	}
}

class TicketBuilder extends CeriosClassAutoBuilder(Ticket) {
	constructor(data?: Partial<Ticket>) {
		super(data, { requiredFields: ["status", "title", "slug", "address.city"] });
	}
}

describe("a class builder's runtime required fields", () => {
	it("count a value from a field initializer", () => {
		const ticket = new TicketBuilder().title("Broken").buildWithoutCompileTimeValidation();

		expect(ticket.status).toBe("open");
		expect(ticket).toBeInstanceOf(Ticket);
	});

	it("count a value the constructor derives from the data", () => {
		expect(new TicketBuilder().title("Broken").buildWithoutCompileTimeValidation().slug).toBe("broken");
	});

	it("count a nested path inside an object the class supplies", () => {
		expect(new TicketBuilder().title("Broken").buildWithoutCompileTimeValidation().address.city).toBe("Utrecht");
	});

	it("report only the fields that neither the builder nor the class supplies", () => {
		const error = captureError(() => new TicketBuilder().buildWithoutCompileTimeValidation());

		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect(error.code).toBe("MISSING_REQUIRED_FIELDS");
		expect(error.missingFields).toEqual(["title", "slug"]);
		expect(error.message).toContain("Missing required fields: title, slug.");
	});

	it("report a field the class sets to null or undefined as missing", () => {
		class Cleared {
			status: string | null = null;

			constructor(data?: Partial<Cleared>) {
				if (data) {
					Object.assign(this, data);
				}
			}
		}
		class ClearedBuilder extends CeriosClassAutoBuilder(Cleared) {}

		const error = captureError(() =>
			new ClearedBuilder(undefined, { requiredFields: ["status"] }).buildWithoutCompileTimeValidation(),
		);
		expect(error.missingFields).toEqual(["status"]);
	});

	it("apply to every validating build variant", () => {
		class StatusOnly {
			status: string = "open";
			title?: string;

			constructor(data?: Partial<StatusOnly>) {
				if (data) {
					Object.assign(this, data);
				}
			}
		}
		class StatusOnlyBuilder extends CeriosClassAutoBuilder(StatusOnly) {}
		const builder = new StatusOnlyBuilder(undefined, { requiredFields: ["status"] }).title("t").status("open");
		const withoutStatus = builder.removeOptionalProperty("title");

		expect(builder.build().status).toBe("open");
		expect(Object.isFrozen(builder.buildFrozen())).toBe(true);
		expect(Object.isFrozen(builder.buildDeepFrozen())).toBe(true);
		expect(Object.isSealed(builder.buildSealed())).toBe(true);
		expect(Object.isSealed(builder.buildDeepSealed())).toBe(true);
		expect(
			new StatusOnlyBuilder(undefined, { requiredFields: ["status"] }).buildWithoutCompileTimeValidation().status,
		).toBe("open");
		expect(withoutStatus.buildWithoutCompileTimeValidation().status).toBe("open");
	});

	it("run the validators and instance validators after the instance check", () => {
		const seen: string[] = [];
		const builder = new TicketBuilder()
			.title("Broken")
			.addValidator((data) => {
				seen.push(`data:${String(data.status)}`);
				return true;
			})
			.addInstanceValidator((ticket) => {
				seen.push(`instance:${ticket.status}`);
				return ticket.slug === "broken" || "wrong slug";
			});

		builder.buildWithoutCompileTimeValidation();

		// A validator receives the collected values, which do not include the class's default.
		expect(seen).toEqual(["data:undefined", "instance:open"]);
	});

	it("report a failing validator after the instance check passes", () => {
		const error = captureError(() =>
			new TicketBuilder()
				.title("Broken")
				.addValidator(() => "nope")
				.buildWithoutCompileTimeValidation(),
		);

		expect(error.code).toBe("VALIDATION_FAILED");
		expect(error.validationErrors).toEqual(["nope"]);
	});

	it("do not construct the class when every required field is set on the builder", () => {
		const builder = new TicketBuilder()
			.status("open")
			.title("Broken")
			.slug("broken")
			.address({ city: "Utrecht" })
			.addValidator(() => "nope");
		Ticket.constructed = 0;

		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow(CeriosBuilderError);
		expect(Ticket.constructed).toBe(0);
	});

	it("construct the class once when a required field is not set on the builder", () => {
		const builder = new TicketBuilder().title("Broken");
		Ticket.constructed = 0;

		builder.buildWithoutCompileTimeValidation();
		expect(Ticket.constructed).toBe(1);
	});

	it("report the missing fields, with the constructor's error as cause, when the constructor throws", () => {
		class Connection {
			host!: string;
			port: number;

			constructor(data?: Partial<Connection>) {
				if (data?.host === undefined) {
					throw new TypeError("host is required");
				}
				this.host = data.host;
				this.port = data.port ?? 5432;
			}
		}
		class ConnectionBuilder extends CeriosClassAutoBuilder(Connection) {}

		const error = captureError(() =>
			new ConnectionBuilder(undefined, { requiredFields: ["host", "port"] }).buildWithoutCompileTimeValidation(),
		);

		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect(error.code).toBe("MISSING_REQUIRED_FIELDS");
		expect(error.missingFields).toEqual(["host", "port"]);
		expect(error.cause).toBeInstanceOf(TypeError);
		expect((error.cause as Error).message).toBe("host is required");

		expect(
			new ConnectionBuilder(undefined, { requiredFields: ["host", "port"] })
				.host("db")
				.buildWithoutCompileTimeValidation().port,
		).toBe(5432);
	});

	it("let the constructor's error through when every required field is set", () => {
		class Strict {
			name!: string;

			constructor(data?: Partial<Strict>) {
				if (data?.name === "bad") {
					throw new RangeError("bad name");
				}
				Object.assign(this, data);
			}
		}
		class StrictBuilder extends CeriosClassAutoBuilder(Strict) {}

		expect(() =>
			new StrictBuilder(undefined, { requiredFields: ["name"] }).name("bad").buildWithoutCompileTimeValidation(),
		).toThrow(RangeError);
	});

	it("report a field the builder sets to undefined over the class's value", () => {
		const error = captureError(() =>
			new TicketBuilder({ status: undefined }).title("Broken").buildWithoutCompileTimeValidation(),
		);

		// The built instance has the builder's undefined, not the class's default.
		expect(error.missingFields).toEqual(["status"]);
	});
});
