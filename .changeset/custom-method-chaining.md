---
"@cerios/cerios-builder": patch
---

The README now explains how one custom method can call another without losing what the first one set. Give the method that gets called a generic `this` parameter: `withId<Self extends UserBuilder>(this: Self): BuilderWith<Self, "id", UserBuilder>`.
