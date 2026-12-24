<div align="center">

**English** · [Русский](README.ru.md)

<img src="web/public/favicon.svg" width="56" alt="">

# OpenLife

**Turn conversations into decisions and tasks**

An AI meeting assistant from [NESHTAT](https://neshtat.ru/).<br>
Run it on your computer without Docker or use a browser with your own server.

[**Open demo**](https://openlife.neshtat.ru/) · [Downloads](https://github.com/NESHTAT/openlife/releases) · [Self-host](#quick-start) · [Roadmap](https://github.com/NESHTAT/openlife/issues/13) · [Apache 2.0](LICENSE)

[![Open an interactive sample meeting](.github/assets/mini-site.png)](https://openlife.neshtat.ru/)

</div>

**[Desktop and Mini](NATIVE.md)** record microphone and system audio and support voice chat about past conversations, four Whisper models and local AI without Docker. [Stable builds for macOS, Windows and Linux](https://github.com/NESHTAT/openlife/releases/latest) · [Changelog](CHANGELOG.md)

**[Self-hosted](deploy/README.md)** runs in a desktop or mobile browser. [Docker Compose](#quick-start) · [Domain and HTTPS](deploy/README.md#openlife-на-vps) · [Models](deploy/README.md#модели-и-квоты) · [Backups](deploy/README.md#проверка-и-восстановление)

**[No installation](https://openlife.neshtat.ru/#example)** — explore a sample meeting or open the [audio notebook](https://openlife.neshtat.ru/#notebook). Your file and notes stay in the browser.

### What’s new in 0.13.0

Before moving to another computer, check your `.openlife` file under **Settings → Account → Backup → Verify**. Enter the backup password. Desktop checks the archive and audio checksums locally and shows the file size and counts of recordings, transcripts, bookmarks and tasks. Your current account stays intact.

Upgrading from 0.12.1? Under **Settings → Recordings and memory → OpenLife updates**, select **Check now** and **Download in browser**, or [choose an installer](https://openlife.neshtat.ru/#install). Verify SHA-256 and [save your profile for rollback](NATIVE.md#переход-с-0121-и-откат). Installation is manual.

## What you can do

Ask “What should I do today?” or “How has the launch deadline changed over the last three meetings?” Follow the answer back to the original words. Under **Tasks → Promises**, filter commitments by deadline and see who you made them to.

With speech recognition enabled, the recorder shows a draft transcript as you speak. Segments usually cover 2–5 seconds, plus processing time. After recording, click a timestamp to listen. A network outage may leave gaps in the draft while audio continues recording locally.

With `compose.diarization.yaml`, your server compares voices. Speaker numbers are provisional, and uncertain matches may have no label. The API keeps temporary voice vectors in process memory, isolated by recording and owner, until preview ends or after two minutes without updates. Draft speech does not enter memory.

In **My day → Meeting calendar**, add a meeting or import an `.ics` file from Apple Calendar, Google Calendar or Outlook. Each import accepts up to 100 one-time events with start times in the coming year. After review, the server receives titles and times, excluding attendee addresses and descriptions. Recurring and all-day events are skipped. Link an event to a person or project on its card. An in-app reminder appears ten minutes before the meeting. Past events expire after about a day.

From 05:00 to noon local time, the **Morning briefing** shows today’s next meeting, up to three personal tasks and two promises to review. It stays hidden when empty.

Expand **Meeting prep** in the briefing or on one of the next three calendar events. For a linked person or project, OpenLife finds decisions, questions and promises in confirmed speech, plus open tasks with owners and deadlines. Compare possible changes against **Previously**. Click a quote to jump to the transcript. No language model is required.

After separate confirmation, **Voice mode** sends speech segments to the transcription service and asks questions in the selected mode. A pause of about one second ends a question. You can interrupt the device’s Russian voice. The microphone turns off when you press Stop, hide the tab or reach ten minutes. Use regular dictation to review text before sending.

<details>
<summary>Enable local semantic search</summary>

After initial setup, run from the project root with Python 3.11+:

```bash
python3 scripts/prepare-local-search.py
docker compose -f compose.yaml -f compose.search.yaml up -d --wait --build
```

The script downloads [multilingual MiniLM](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2) (Apache-2.0, about 128 MB), verifies SHA-256 and saves files in `.local/search`. For speaker separation, add `-f compose.diarization.yaml` before `-f compose.search.yaml` and configure the voice model directory. Use the same Compose files for updates.

The server CPU encodes queries and newly confirmed speech even in **No AI** mode. To index an existing archive, the operator runs `docker compose -f compose.yaml -f compose.search.yaml exec api python -m openlife.reindex --owner UUID` with the consenting owner’s ID. Search considers the first 128 tokens per phrase. Check suggested matches and changes against the source. When chat resumes, up to 100 previous answers from the same conversation, mode, model, period and recording selection help rank sources locally.

</details>

## Try it without signing up

**Who promised to send the poster to print, and by when?** Open the [sample meeting](https://openlife.neshtat.ru/#example), click a timestamp and compare the task with the original statement. Edit the minutes and download a TXT file.

In the [audio notebook](https://openlife.neshtat.ru/#notebook), play your own file and add timestamped notes. Audio and notes stay in your browser. Download your notes before closing the tab. For automatic transcription, install OpenLife on your server or use Desktop.

<details>
<summary>Run the demo locally</summary>

With Node.js 22 and npm, run from the repository root:

```bash
npm --prefix web ci
npm --prefix web run demo
```

Open the address printed in the terminal. The meeting is fictional. No model keys are needed.
</details>

## OpenLife on your server

![Desktop and mobile views with upload, microphone, recent recordings and fictional favorites](.github/assets/workspace.png)

- **Recording and transcription.** Record from the microphone or upload audio or video. Enable speaker separation to distinguish participants.
- **Minutes.** Choose a template, check decisions against the recording and download a Word document.
- **Search and AI questions.** Find a phrase or ask about a meeting. Open the source statement to verify the answer.
- **Tasks.** Track assignments across meetings, check deadlines and mark tasks complete.
- **My day.** Review decisions, tasks and open questions for today, the week or the month so far. Confirm your statements in the transcript to ask follow-up questions across conversations.
- **Daily plan.** Ask what to do today. Chat lists overdue personal tasks, tasks due today, important undated tasks and meetings before local midnight. Undated promises from confirmed speech come up for review after three days. Follow links to the recording or calendar. No external model is needed.
- **Personal promises.** Open **Tasks → Promises** or ask what you promised and to whom. Local rules find explicit commitments in confirmed speech and identify recipients by participant name, role or `@handle` when possible. “What did I promise today?” uses the recording date; “Promises due today” uses the deadline in your time zone. Filter by overdue or undated, then click to verify. Completed, rejected and canceled tasks are excluded.
- **People and projects.** Add people and a project when uploading. Matching names at the same organization are grouped, so add surnames where needed. A confirmed statement such as `Обсудили проект „Галерея“` (We discussed the Gallery project) can link a project automatically. Verify word-based matches against the source.
- **Search and chat.** Press `⌘ K` or `Ctrl K` to search recordings, people and projects. Local search accounts for word forms and related concepts. AI vector search requires an embedding provider and indexed speech. History shows up to 200 recent memory queries. Resuming defaults to **No AI**. Follow-ups with the same model and period use up to two previous questions.
- **Voice.** Dictation lasts up to 30 seconds and requires transcription permission and confirmation of the service address. Temporary audio is deleted after processing. Text stays in the input until sent. Playback needs a local Russian voice with Web Speech API support.

You control recording storage, retention and which models receive audio or text. Connect local models to keep processing inside your network.

<a id="быстрый-старт"></a>

## Quick start

Community requires Git, Python 3 and Docker Compose. A username and password are enough; no mail server is required.

```bash
git clone https://github.com/NESHTAT/openlife.git
cd openlife
python3 scripts/configure.py
```

For transcription and automatic minutes, [configure models](deploy/README.md#модели-и-квоты) in the generated `.env`. Start OpenLife:

```bash
docker compose up -d --build --wait
```

Open **<http://localhost:8080>**. If registration is enabled, create an account or select **Sign in**. The [example meeting](http://localhost:8080/example) works without registration.

## Model center

Under **Settings → AI models**, choose Groq, OpenAI, Gemini or OpenRouter, enter a key and select **Check and connect**. OpenLife verifies the key and fetches the catalog. A listing does not guarantee plan access or streaming JSON support. Groq needs Whisper Large V3 or Turbo access. After upgrading, refresh the model list without re-entering your key.

The latest connection becomes active. Choose different models from one provider for chat and analysis. Chat starts in **No AI** mode, with your selection first among AI options. Transcription uses personal Groq or server ASR independently of chat. Audio, text excerpts and automatic minutes require separate permissions. Replacing or removing a key resets permissions. Removing a key in OpenLife does not revoke it at the provider.

For Ollama, install the models and set `OPENLIFE_OLLAMA_URL` on the server, for example `http://192.168.10.20:11434/v1`, with `OPENLIFE_PRIVATE_PROVIDER_IPS='["192.168.10.20"]'`. Recreate the API and worker. Select Ollama and **Connect Ollama**. Other providers’ keys are not sent to Ollama. Audio processing stays where it was configured.

**Chat costs** lists saved AI requests over 30 days and provider-reported tokens. Enter prices per million input and output tokens for an estimate. Minutes, audio and requests without saved statistics are excluded.

Personal keys override server defaults for your account and are stored encrypted in PostgreSQL (AES-256-GCM). New installations generate `OPENLIFE_MODEL_VAULT_KEY` in `.env` via `scripts/configure.py`. For existing installations, run `python3 scripts/enable-model-keys.py` once and rebuild with your usual Compose files. The API and worker need the same secret. Back up `.env` separately from the database or you’ll need to reconnect personal keys if it is lost.

In the recorder, **Highlights** filters for decisions, promises, deadlines, tasks and questions. Local rules apply labels without extra model requests or automatic task creation.

## Weekly project review

Open **My day → Week** or **Last week** on the home page. The review runs from Monday through the selected date in local time. An explicit project takes precedence over names found in confirmed speech. Ambiguous meetings only appear in the overall summary.

Each project starts with open tasks due next calendar week, then possible changes, decisions, other open tasks, questions and completed tasks. Status reflects the present, so a completed task may have closed outside that week. Click an item to open the timestamped transcript. No language model is needed.

## Timeline

Choose a day, Monday-based week or calendar month in your browser’s time zone. Filter conversations, meetings, decisions, tasks, bookmarks, memories, events or active goals by last change. Click to open the source, statement, goal or meeting. Calendar entries remain available while stored in the calendar.

## Personal memory and meetings

Under **Personal memory → Add**, choose a goal, habit or preference. The last three active goals appear on the home page. A topic such as “Exhibition” brings the note into matching calendar and home page meetings. Matching uses a whole word or phrase, ignoring case, in meeting titles, linked projects and participant names. Archived notes stay out of summaries.

For the next three meetings linked to a person or project, the server also finds confirmed statements and open tasks without an external model. Follow timestamps to the conversation. Notes are included in data exports and deleted when processing consent is withdrawn.

## Reminders

The bell shows up to three accepted or in-progress personal tasks due by tomorrow, two undated promises older than 72 hours from confirmed speech and one active goal unchanged for a week. Tasks with an explicit assignee are excluded. Open the original statement or goal from a reminder.

Choose **Done** to close a task or promise. **Set deadline** turns an undated promise into an accepted task. **Reschedule** changes an existing due date. If the task has changed, reopen the bell to refresh.

Snooze until the next day or for seven calendar days in your browser’s time zone. Snoozing applies across devices without changing deadlines or status. Reminders refresh when you open the bell, return to the tab or every five minutes while the app is open. They need no external model or system notifications.

## Documentation

- [Team deployment](deploy/README.md) — domains, HTTPS, speaker separation and backups.
- [Development and checks](CONTRIBUTING.md) — Vite, tests and contributions.
- [Report a security issue privately](SECURITY.md).
- [Apache 2.0](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).

## OpenLife roadmap

[Releases](https://github.com/NESHTAT/openlife/releases) · [Roadmap](https://github.com/NESHTAT/openlife/issues/13) · [Mobile beta](https://github.com/NESHTAT/openlife/milestone/1)

[Suggest a feature](https://github.com/NESHTAT/openlife/issues/new?template=feature.yml) with a fictional example free of personal data.

## Key terms

- **ASR** — automatic speech recognition converts recorded speech into text.
- **Diarization** — grouping speech by speaker without necessarily identifying people by name.
- **Timestamp** — a time reference linking a passage to its place in a recording.
- **Embedding** — a numeric representation of text used to find similar meanings.
