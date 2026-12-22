# One account for Trophy Rooms and Shiny Radar

Approved by the owner on 2026-12-22.

## Why

Both apps sign people in through the same Supabase project, so a login already works in both. The name, bio, picture and social handles don't: they sit on Trophy Rooms' `User` row, and Shiny Radar has none of them. The owner wants the account tab to be the same in both apps, told to users plainly, and built once.

This replaces the earlier decision in Shiny Radar's accounts spec that each app keeps its own profile.

## What we're building

1. **One record per login** for the name, bio, picture and social handles. The Trophy Rooms backend owns it and is the only thing that writes it.
2. **One account screen** for both websites, in a package both install (`G3mha/shared-account`): profile, email, password and connected accounts. The iOS app keeps its own screen and uses the same record and rules.
3. **Disclosure**: a one-time notice in both apps, a line on the account screen, and both privacy pages.
4. **Deleting one app's account** keeps the shared profile while the other app is in use. Deleting the last one removes the record and the picture file.

Not in this work: PlayStation and RetroAchievements linking stay in Trophy Rooms, because they only import trophies. Trophy Rooms' pinned games and Shiny Radar's username stay where they are.

## Approaches considered

- **A neutral record owned by this backend (chosen).** One set of rules, one place that stores pictures, no new service.
- **A separate account service.** Cleaner on paper, but one more thing to deploy and watch for four fields.
- **One hosted account page.** Sessions aren't shared across the two domains, so people would sign in again.
- **Let Shiny Radar people have a `User` row.** Every public query would need to filter them out, and account deletion couldn't tell who uses Trophy Rooms.

## The record

`SharedProfile`, keyed by the Supabase id: `name`, `bio`, `avatarPath`, and `SharedProfileLink` rows (one per network). `User` points at it with a required foreign key that refuses to delete a profile still in use here. The GraphQL API keeps its shape (`User.name`, `bio`, `avatarUrl`, `socialLinks`, `updateMyProfile`), so shipped iOS builds keep working.

The old columns and `UserSocialLink` stay in the database until the new code has run in production, under `legacy` names in the Prisma schema so nothing reads them by accident. A second migration drops them.

## The HTTP API

Plain JSON next to `/graphql`, because Shiny Radar has no GraphQL client and a GraphQL request from a signed-in person creates a Trophy Rooms account.

| Route | Who | What |
|---|---|---|
| `GET /shared-profile` | the login's token | `{ name, bio, avatarUrl, socialLinks: [{ network, handle }] }`. A login with no record yet gets its sign-in name and nothing else. |
| `PATCH /shared-profile` | the login's token | Any of `name`, `bio`, `avatarPath`, `socialLinks`. Answers with the whole profile. |
| `DELETE /shared-profile` | the login's token | Deletes the record and pictures unless Trophy Rooms still uses them. Answers `{ deleted }`. |
| `GET /shared-profile/<login id>` | anyone | `{ bio, avatarUrl }`, only when that login has a public page: a Trophy Rooms account that isn't suspended, or a published Shiny Radar profile. 404 otherwise. |

`updateMyProfile` and `PATCH` call the same function, so the limits, the word filter and picture cleanup exist once. A suspended person's writes are refused on both.

## Rules people will notice

- A sign-in picture is never published on its own. People choose "Use my sign-in picture".
- A public Shiny Radar profile shows the shared picture and bio, and never the real name. The chosen shiny shows when there's no shared picture.
- An unreachable Trophy Rooms API never breaks a Shiny Radar profile. It shows without the picture and bio.
- Deleting a Shiny Radar account first removes the shared profile through this API. If that fails, nothing is deleted and the person can try again.
