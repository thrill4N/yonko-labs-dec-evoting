# Democracy Land E-Voting System Prototype

**Team:** Yonko Labs  
**Event:** DEC Hackathon · December 2026  

A prototype electronic voting platform built for the **Democracy Land Electoral Commission (DEC)**. The system simulates local provincial elections across four provinces (**Ballotia**, **Liberia**, **Votara**, and **Franchisia**) and four political parties (**The Red Party**, **The Blue Party**, **The Gold Party**, and **The Green Party**).

It consists of two separate web applications backed by one modular API and two physically isolated PostgreSQL databases:
- **Voter Portal:** Lets registered citizens verify their ID number and cast a single vote in their registered province.
- **Election Analytics Dashboard:** Lets authorised DEC analysts monitor live totals, votes per party, and live rankings per province and nationally.

## Live Demo

| What | Link |
| :--- | :--- |
| **Polling station (Voter Portal)** | https://yonko-labs-dec-evoting.vercel.app |
| **Analyst Dashboard** | https://yonko-labs-dec-evoting.vercel.app/analytics/ |
| **API docs** | https://yonko-labs-dec-evoting.vercel.app/api/docs |
| **Source code** | https://github.com/thrill4N/yonko-labs-dec-evoting |

---

## Team Members

| Member | Role |
| :--- | :--- |
| **Keletso Ramothibe** | Frontend · Requirements · Proposal |
| **Nkululeko Khalishwayo** | Database · Stack · GitHub |
| **Katleho Tsotetsi** | Backend · Architecture |

---

## Deliverables

| Deliverable | Type | Link |
| :--- | :--- | :--- |
| **Proposal (Presentation)** | PowerPoint | [Yonko Labs – E-Voting System Proposal.pptx](https://drive.google.com/file/d/1svPDBUdVI7QW0_rB1cNxmOkgM3qcGoo-/view?usp=drive_link) |
| **Technology Stack** | PDF | [DEC E-Voting System — Tech Stack Rationale.pdf](https://drive.google.com/file/d/15nE4uzpDhRpOVihwX5wYNPSCPMG7A9pd/view?usp=drive_link) |
| **Software Requirements Document** | Word document | [E-Voting System – System Requirements Document.docx](https://drive.google.com/file/d/1tp8ag81tlMt_85Bk1x6PJADZIjIcusiT/view?usp=drive_link) |
| **Architecture Diagram** | JPG | [System Architecture](https://drive.google.com/file/d/1lEFYkUW0pwmoYn04TmnFcqhzXdeuVJ0o/view?usp=drive_link) |
| **Database ERD** | PDF | [Database ERD](./docs/database%20erd.drawio.pdf) |
| **UML Diagram** | JPG | [UML Diagram](./docs/uml.jpg) |
| **Repository** | Site | [Repository Link](https://github.com/thrill4N/yonko-labs-dec-evoting.git) |
| **Live App** | Site | [yonko-labs-dec-evoting.vercel.app](https://yonko-labs-dec-evoting.vercel.app) |

---

## Technology Stack

Every technology choice favours **auditability, simplicity, and strict separation between voters and ballots**.

| Layer | Chosen | Why It Was Chosen | What We Passed On |
| :--- | :--- | :--- | :--- |
| **Frontend** | **React + TypeScript (Vite) + Recharts** | Fast to build with reusable components, and deploys **two separate small apps** so a voter's browser never receives analyst code or routes. | **Next.js:** Server-side rendering adds complexity without helping a private terminal.<br>**Flutter:** The terminal runs in a browser, so a cross-platform UI kit is not needed. |
| **Backend** | **Python 3.12 + FastAPI + Pydantic** | Quick to build and test under hackathon time pressure. Every request is validated against a typed model, and FastAPI auto-generates interactive docs for judges. | **C# ASP.NET Core:** Capable and solid, but Python gets us to a tested prototype sooner. |
| **Data Access** | **psycopg 3 (plain, parameterised SQL)** | Keeps SQL explicit and readable so judges can inspect the exact single atomic statement that prevents double voting. | **An ORM:** Hides the exact concurrency and integrity SQL we want judges to audit. |
| **Database** | **PostgreSQL on Supabase (free tier, 2 projects)** | Voting rules are relational, so the database enforces integrity via keys, unique constraints, and atomic updates. Totals and rankings are simple grouped counts. Two separate projects physically isolate the voter registry from the ballot box. | **Firebase:** Weak at relational grouping and counting.<br>**MongoDB:** Pushes integrity rules into application code instead of the database.<br>**MySQL:** No clear advantage here; Supabase provides managed Postgres for free. |
| **Live Updates** | **Server-Sent Events (SSE)** | Data only needs to flow one way—from the server to the analyst dashboard. | **WebSockets:** Adds two-way channel overhead we do not need. |
| **Architecture & Hosting** | **Single modular API + Docker Compose + free tiers** | Keeps a prototype this size simple without microservice network failures, and costs nothing to run. | **Microservices:** Adds distributed failure modes with no benefit at this scale.<br>**Paid plans:** Unnecessary for 100 sample voters and 10 analysts; free services are warmed up before judging. |

### Core Design Principles
- **Physical isolation over logical separation:** Two separate Supabase projects mean there is no shared ID, row order, or transaction counter linking a voter to a ballot.
- **Database-enforced rules over app-code promises:** PostgreSQL with raw SQL (`psycopg 3`) handles race conditions (such as two terminals submitting the same ID at once) in one atomic `UPDATE`.
- **Minimal attack surface:** Two separate React apps, one-way SSE instead of WebSockets, and a single FastAPI monolith keep the prototype easy to secure, test, and explain.

---

## Key Security & Integrity Highlights

- **No double voting:** One atomic `UPDATE ... WHERE has_voted = false` in the voter registry plus a unique ballot token nonce in the ballot box.
- **Voter confidentiality:** Voter IDs are stored as text (preserving leading zeros) and saved only as keyed HMAC hashes. Analyst DB role is read-only and restricted to aggregate totals.
- **Analyst authentication:** Passwords are hashed with Argon2id, locked after 5 failed attempts, and protected by `HttpOnly`, `Secure` session cookies.
- **Tamper-evident audit log:** Append-only hash chain recording sign-ins, rejections, terminal province changes, and ballot box checkpoints.

---

## How to Run the App

Use two browser tabs on the live link: one is the **polling station**, the other is the **analyst dashboard**.

1. **Open the link.** Open https://yonko-labs-dec-evoting.vercel.app in one tab and https://yonko-labs-dec-evoting.vercel.app/analytics/ in another.
2. **Set up a station.** In the first tab, choose a province, enter the official PIN and pick **Cast vote**. The station shows a waiting screen until voting opens.
3. **Open voting.** In the dashboard tab, sign in with an analyst ID and password and click **Open voting**, then confirm. Within about 5 seconds the station moves to the ID screen.
4. **Cast a vote.** Enter a 13-digit ID registered in that province, choose a party and confirm. Then try the checks: the same ID again (*already voted*), an ID from another province (*wrong province*) and a made-up number (*not registered*) are all refused.
5. **Watch and close.** The dashboard's Overview and Province pages update live, and the Audit page shows the logged events and an intact hash chain. Click **Close voting** to end the election: every station then shows the final results.

**Sign-in details:** the official PIN comes from the team. Analyst IDs and passwords, and the voter IDs, come from the hackathon dataset (`Analyst Data` and `Voter Data` sheets). They are not stored in this repository.

**Good to know:**
- Closing voting is final, so only close it when you have finished testing.
- 5 wrong passwords lock an analyst ID for 15 minutes; use another analyst ID if that happens.

**Run it on your own computer:** see [`yonko-evoting-frontend/README.md`](./yonko-evoting-frontend/README.md). In short, `cd yonko-evoting-frontend`, `npm run install:all`, `npm run build`, `npm run preview`. Without database settings it runs in **demo mode** with sample data, and the dashboard's **Reset demo** button starts a fresh election.
