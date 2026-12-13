import ts from "typescript-6";
import { describe, expect, it } from "vitest";

// Code that uses the builders compiles with `exactOptionalPropertyTypes`, which tells an
// optional property apart from one that may hold `undefined`. The project itself compiles
// without it, so this compiles a file that uses the builders with it.
//
// Runs the TypeScript 6 compiler API, because TypeScript 7 (native) has no JavaScript API.

const SOURCE = `
import { CeriosAutoBuilder, CeriosClassAutoBuilder, RequiredFieldsRecord } from "../../src/index";

interface Name {
	id: string;
	middle: string | null;
}

declare const strict: boolean;

// The README's example: an entry that may be left out can be given the value undefined.
export const record: RequiredFieldsRecord<Name> = { id: true, middle: strict ? true : undefined };

export class NameBuilder extends CeriosAutoBuilder<Name>() {
	constructor(data?: Partial<Name>) {
		super(data, { requiredFields: { id: true, middle: undefined } });
	}
}

class Person {
	name!: string;
	readonly id: string = "p1";
	constructor(data?: Partial<Person>) {
		Object.assign(this, data);
	}
}

export class PersonBuilder extends CeriosClassAutoBuilder(Person) {
	constructor(data?: Partial<Person>) {
		super(data, { requiredFields: { name: true, id: strict ? true : undefined } });
	}
}
`;

const testDirectory = `${ts.sys.getCurrentDirectory().replace(/\\/g, "/")}/tests/index`;
const fileName = `${testDirectory}/__exact-optional-property-types__.ts`;

function diagnosticsOf(source: string): string[] {
	const options: ts.CompilerOptions = {
		strict: true,
		exactOptionalPropertyTypes: true,
		target: ts.ScriptTarget.ES2019,
		module: ts.ModuleKind.CommonJS,
		skipLibCheck: true,
		noEmit: true,
	};
	const host = ts.createCompilerHost(options);
	const readFile = host.readFile.bind(host);
	const fileExists = host.fileExists.bind(host);
	const getSourceFile = host.getSourceFile.bind(host);
	host.readFile = (name): string | undefined => (name === fileName ? source : readFile(name));
	host.fileExists = (name): boolean => name === fileName || fileExists(name);
	host.getSourceFile = (name, languageVersion): ts.SourceFile | undefined =>
		name === fileName ? ts.createSourceFile(name, source, languageVersion) : getSourceFile(name, languageVersion);
	const program = ts.createProgram([fileName], options, host);
	return ts
		.getPreEmitDiagnostics(program, program.getSourceFile(fileName))
		.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
}

describe("exactOptionalPropertyTypes", () => {
	it("lets an entry of the required-fields record that may be left out be undefined", () => {
		expect(diagnosticsOf(SOURCE)).toEqual([]);
	});

	it("still requires every entry that must be listed", () => {
		const missingId = SOURCE.replace("{ id: true, middle: strict ? true : undefined }", "{ middle: true }");

		expect(diagnosticsOf(missingId).join("\n")).toContain("'id'");
	});
});
