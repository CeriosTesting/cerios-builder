import ts from "typescript-6";
import { describe, expect, it } from "vitest";

// Code that uses the builders compiles with `declaration: true`, which project references and
// published libraries need. A declaration file may have to spell out a builder's type-only
// members, so every one of them must be nameable from outside the package.
//
// Runs the TypeScript 6 compiler API, because TypeScript 7 (native) has no JavaScript API.

const SOURCE = `
import {
	AutoBuilderBase,
	BuilderExtension,
	BuilderWith,
	BuilderWithout,
	CeriosAutoBuilder,
	CeriosClassAutoBuilder,
	ClassAutoBuilderBase,
} from "../../src/index";

type BasePost = { postId: string; tags?: string[] };
type CreatePost = BasePost & { title: string };

export function BasePostBuilder<TBuilder extends AutoBuilderBase<BasePost>>(Builder: TBuilder) {
	abstract class PostBuilder extends Builder {
		tagged(): BuilderWith<this, "tags"> {
			return this.tags(["a"]);
		}
	}
	return PostBuilder as BuilderExtension<TBuilder, PostBuilder>;
}

export class CreatePostBuilder extends BasePostBuilder(CeriosAutoBuilder<CreatePost>()) {
	static create() {
		return new CreatePostBuilder();
	}
	complete(): BuilderWith<this> {
		return this.postId("1").title("t");
	}
	withoutTitle(): BuilderWithout<this, "title", CreatePostBuilder> {
		return this.removeRequiredProperty("title");
	}
}

export const completePost = CreatePostBuilder.create().complete();

abstract class Entity {
	id!: string;
}
class Order extends Entity {
	total!: number;
	constructor(data?: Partial<Order>) {
		super();
		Object.assign(this, data);
	}
}

export function EntityBuilder<TBuilder extends ClassAutoBuilderBase<Entity>>(Builder: TBuilder) {
	abstract class WithId extends Builder {
		newId() {
			return this.id("generated");
		}
	}
	return WithId as BuilderExtension<TBuilder, WithId>;
}

export class OrderBuilder extends EntityBuilder(CeriosClassAutoBuilder(Order)) {}
export const order = new OrderBuilder().newId().total(3);
`;

const testDirectory = `${ts.sys.getCurrentDirectory().replace(/\\/g, "/")}/tests/index`;
const fileName = `${testDirectory}/__declaration-emit__.ts`;

/** Emits the declaration file for SOURCE and returns its text and the diagnostics. */
function emitDeclarations(): { declarations: string; diagnostics: string[] } {
	const options: ts.CompilerOptions = {
		strict: true,
		target: ts.ScriptTarget.ES2019,
		module: ts.ModuleKind.CommonJS,
		skipLibCheck: true,
		declaration: true,
		emitDeclarationOnly: true,
	};
	const host = ts.createCompilerHost(options);
	const readFile = host.readFile.bind(host);
	const fileExists = host.fileExists.bind(host);
	const getSourceFile = host.getSourceFile.bind(host);
	host.readFile = (name): string | undefined => (name === fileName ? SOURCE : readFile(name));
	host.fileExists = (name): boolean => name === fileName || fileExists(name);
	host.getSourceFile = (name, languageVersion): ts.SourceFile | undefined =>
		name === fileName ? ts.createSourceFile(name, SOURCE, languageVersion) : getSourceFile(name, languageVersion);
	let declarations = "";
	host.writeFile = (name, text): void => {
		if (name.endsWith("__declaration-emit__.d.ts")) {
			declarations = text;
		}
	};
	const program = ts.createProgram([fileName], options, host);
	const result = program.emit(program.getSourceFile(fileName));
	const diagnostics = [
		...ts.getPreEmitDiagnostics(program, program.getSourceFile(fileName)),
		...result.diagnostics,
	].map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
	return { declarations, diagnostics };
}

const { declarations, diagnostics } = emitDeclarations();

describe("declaration emit", () => {
	it("works for the base-builder function pattern and the helper types, on both builders", () => {
		expect(diagnostics).toEqual([]);
	});

	it("writes the builder types by name where it can", () => {
		expect(declarations).toContain("completePost: BuilderWith<CreatePostBuilder>");
		expect(declarations).toContain("complete(): BuilderWith<this>");
	});
});
