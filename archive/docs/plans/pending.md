# Pending

**Decision, 24 November: the agents get a working drive, and the glasses publish the save.** The drive is the wearer’s Google Drive, opened one folder at a time. Calendar and Gmail decide which folder matters. The agents read and prepare a change through one filesystem-shaped handle. The lenses show that change. A tap writes it back to Drive.

Garden is the reference for the shape of that handle, not the codebase and not the product. Garden mounts its own cloud files onto a Mac so Finder and Resolve can open them without keeping a full copy, streams only the ranges an app asks for, and publishes a conflict copy when two saves collide. Pending keeps those three behaviors and points them at a different user and a different disk.

The user is someone already in Google Workspace. The disk is Google Drive. The programs using the mount are our agents, not Finder. The publish waits for a tap, because an agent does not get to save over a person’s doc on its own. Track is AI Assistants & Work. The listed apps are Google Calendar, Gmail, and Drive. OpenRouter writes the draft. The new work starts after 23 November 2026.

## What “mounted” means here

Google Drive for Desktop already puts Drive on the Mac for a person. Docs and Sheets on that mount are shortcuts, not the text inside them. An agent that reads the local path gets a name and an empty body. Pending’s mount is a small drive inside our server, with the operations a careful reader actually needs:

| Operation | Drive behavior | Bound |
| --- | --- | --- |
| `open(folder)` | The folder linked on the next calendar event, else the one folder the wearer pinned | One folder, not My Drive |
| `list` | `files.list` for that folder | Names, mime types, modified time |
| `read(file)` | Docs and text export to plain text. A Sheet exports a small range. | 8 KB |
| `read` of video, images, binaries | Name and link only | No bytes in the model |
| `write(file, body)` | Held until the tap | One doc append, or one new short doc |
| Conflict | `modifiedTime` changed since the read | Sibling file, the original stays |

The session cache holds the exported text of the open file. A glasses refresh does not export again. Leaving the plugin drops the poll. The server can keep the prepared write. The lenses cannot.

A macFUSE mount of Drive is the same interface later, for a person who wants the folder in Finder. It is not this week. The hackathon consumer of the mount is the agent.

## What the wearer sees

The card is one prepared save, already filled from the file the agent opened.

```
Thu review
Notes: pilot is blocked
Append: ask about the pilot
> Save to Notes
  Skip
```

Scroll moves between prepared saves. A short phrase rewrites the body and does not touch Drive. Click publishes. If Notes changed after the agent read it, the same tap creates `Notes (aside)` beside it and leaves Notes alone. An empty queue is `Quiet`.

The mount is what makes the line true. Without it, the model invents “ask about the pilot.” With it, that sentence is what the open doc still does not say.

## How the agents use the drive

One handle, four jobs. They share the open folder. They do not each grow a Drive client.

1. **Calendar** finds the next event and the Drive file or folder attached to it. That attachment is the folder the mount opens. No attachment: the pinned folder, and the card says so.
2. **Reader** lists that folder and reads the one doc the event names. The draft is a single insert: a paragraph, a checklist line, or a follow-up.
3. **Mail** runs only when a thread is waiting on that same work. It may quote the open doc. It does not attach the binary. The write, if the card is a mail card, is a Gmail draft the tap sends.
4. **Filer** accepts one phone photo while the plugin is open, names it from the folder, and leaves `Save photo to this folder` as the next card.

The glasses still show one card. The crew is invisible. Gmail, Calendar, and Drive stay the core. The mount is the way Drive is reached, which is the Workspace piece Garden suggested: one place to open, read a bounded slice, and save back.

## Week

Tuesday 24 November through Sunday 29 November, 23:59 Dubai. The demo account is a test user on a Google Cloud project in testing mode. Sign-in is a pairing page outside the Even Hub WebView. The token stays on the server.

| Day | What lands | Finished means |
| --- | --- | --- |
| Tue 24 | Pairing. `open` + `list` on one pinned folder. Simulator shows a fixture card. | A folder listing returns real names. |
| Wed 25 | `read` exports one Google Doc, capped at 8 KB. Tap appends one paragraph through the Docs API. | The paragraph is visible in the Doc. |
| Thu 26 | The folder comes from the next Calendar event’s Drive attachment. OpenRouter writes the insert from the export. A phrase revises it. | The card quotes the doc. The tap is what writes. |
| Fri 27 | Conflict path: if `modifiedTime` moved, the tap creates a sibling doc. Rough cut under three minutes. | Notes is unchanged in that take. The aside file exists. |
| Sat 28 | Final video and the README. Mail send only if the doc save already survived a rehearsal. | The video is the doc read and the save. |
| Sun 29 | Submit. | AI Assistants & Work. One project. |

Description: “The notes for a meeting sit in Drive, and the phone comes out to change them. Pending opens that one folder, reads the doc, and holds a short addition on the glasses. A tap appends it. If the doc moved, the tap writes a sibling and leaves the original. Track: AI Assistants & Work.”

## What this week does not build

A copy of Garden. A Mac filesystem, a byte-range cache of video, S3, drive membership, or an inbox of our own. A browse of My Drive on the lenses. A merge of two docs. A second storage provider. Telegram. Background alerts on the glasses. Any write that skips the tap.

The mount is four operations and a conflict rule. The app is the card that publishes them.
