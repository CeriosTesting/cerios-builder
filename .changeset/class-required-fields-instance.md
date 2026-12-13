---
"@cerios/cerios-builder": major
---

A class builder's runtime `requiredFields` now count a value the class supplies itself. A required field the builder did not set is looked up on the instance before it is reported as missing, so a field initializer or a value the constructor derives satisfies it:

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
