# SpectrumLens step by step (Windows PowerShell)

This guide assumes you have never done this before. Copy each command exactly, one line at a time, and check that the output looks like the "You should see" note before moving on.

> **Never paste the course key into any file in this folder.** Set it in the terminal only, as the course guide shows. Git uploads every file in the folder to GitHub.

---

## Part 0: One-time setup

You need four things.

1. **Node.js 22.18 or newer.** Check with `node --version`.
2. **Git.** Check with `git --version`. If it isn't installed, run `winget install Git.Git`, then close and reopen PowerShell.
3. **A GitHub account.** Sign up at github.com if you don't have one.
4. **Cordis.** It's installed already: `cordis --help` and `cordis-evolution status` both work.

Tell Git who you are. You only do this once; use your own name and the email of your GitHub account:

```powershell
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```

---

## Part 1: Put SpectrumLens in place

1. Unzip `SpectrumLens.zip` into your user folder, so you end up with `C:\Users\<you>\SpectrumLens`.
2. Open PowerShell and go into the folder:

```powershell
cd $HOME\SpectrumLens
```

From now on, **always run commands from this folder**. If you open a new PowerShell window, run the `cd` line again.

---

## Part 2: Check that everything works

```powershell
npm run verify
```

You should see: `OK: 968 fixture files match the manifest ...`

```powershell
npm test
```

You should see 41 tests, each with a ✔, and `fail 0` at the end. This takes about half a minute.

```powershell
npm run benchmark
```

You should see a table of Pd and Pfa for each SNR slice, five `PASS` lines, and `Overall: PASS`. This command rewrites the acceptance evidence in `reports\`. Open `reports\acceptance.md` to read it.

---

## Part 3: Put it on GitHub (first push)

1. Go to github.com and click **+** (top right), then **New repository**.
2. Name it `SpectrumLens`. Choose **Public**, unless your instructor wants it private. **Leave every "Initialize" box unticked**: no README, no .gitignore, no license. Click **Create repository**.
3. Back in PowerShell, in the SpectrumLens folder, run these lines one by one. Replace `<your-username>` with your GitHub username:

```powershell
git init
git add .
git commit -m "SpectrumLens v1.0: DSP library, I/Q fixtures, detectors, acceptance evidence"
git branch -M main
git remote add origin https://github.com/<your-username>/SpectrumLens.git
git push -u origin main
```

The first push opens a browser window to sign in to GitHub. Approve it. Then refresh the repository page on GitHub to see your files.

After the push, open the **Actions** tab on GitHub. It runs the tests automatically on Windows and Linux, and a green tick means everything passed.

---

## Part 4: First demo, detecting occupied bands in a recording

```powershell
npm run analyze -- fixtures\demo\demo_mixed_p03.sigmf-meta
```

You should see a table of 8 channels. Channels ch1, ch3, ch4 and ch6 are marked `OCCUPIED` by both detectors.

Now try the harder recording, where the signals are at -9 dB:

```powershell
npm run analyze -- fixtures\demo\demo_weak_m09.sigmf-meta
```

---

## Part 5: Create the Cordis harness

1. Connect Cordis the way page 2 of the course guide shows: three `$env:` lines that you type into PowerShell. Don't save them in a file.
2. Describe the harness. This sends the text in `docs\cordis\01_create_harness.txt`:

```powershell
cordis-agent (Get-Content -Raw .\docs\cordis\01_create_harness.txt)
```

3. Write down the tracking ID it prints. Then watch for version 0.0.1:

```powershell
cordis-evolution watch
```

4. When `0.0.1` appears, press **Ctrl+C**.

---

## Part 6: Run the harness twice and check it

**Run 1** (the +3 dB demo):

```powershell
npm run cordis:prompt -- fixtures\demo\demo_mixed_p03.sigmf-meta
cordis-agent (Get-Content -Raw .\runs\cordis_prompt_demo_mixed_p03.txt) | Out-File -Encoding utf8 .\runs\cordis_reply_demo_mixed_p03.txt
npm run cordis:check -- .\runs\cordis_reply_demo_mixed_p03.txt .\runs\evidence_demo_mixed_p03.json .\fixtures\demo\demo_mixed_p03.labels.json
```

The last command prints whether the reply passed the success test, and the harness's Pd and Pfa against the ground truth. SpectrumLens computes these numbers itself; the harness never sees the labels.

**Run 2** (the weak -9 dB demo):

```powershell
npm run cordis:prompt -- fixtures\demo\demo_weak_m09.sigmf-meta
cordis-agent (Get-Content -Raw .\runs\cordis_prompt_demo_weak_m09.txt) | Out-File -Encoding utf8 .\runs\cordis_reply_demo_weak_m09.txt
npm run cordis:check -- .\runs\cordis_reply_demo_weak_m09.txt .\runs\evidence_demo_weak_m09.json .\fixtures\demo\demo_weak_m09.labels.json
```

Open the two reply files in Notepad (`notepad .\runs\cordis_reply_demo_weak_m09.txt`). Then write **one thing the harness should do better** in `runs\NOTES.md`. For example: "it marked a channel occupied when the detectors disagreed without saying why".

Save your progress to GitHub:

```powershell
git add -A
git commit -m "Cordis harness v0.0.1: two runs with independent checks"
git push
```

---

## Part 7: Evolve

### 7a. Evolve the Cordis harness (the signed APM loop)

1. Open `docs\cordis\02_improve_harness_example.txt` in Notepad and rewrite the "Change:" sentence to match your note from Part 6. Don't use double quotes.
2. Send the improvement and wait for the new version:

```powershell
cordis-agent (Get-Content -Raw .\docs\cordis\02_improve_harness_example.txt)
cordis-evolution watch
```

3. When the new version appears, press Ctrl+C and repeat **both runs from Part 6**. Compare the `cordis:check` results before and after.
4. If the new version is worse, run `cordis-evolution rollback`.

### 7b. Evolve the signal window (the SpectrumLens gate)

If a Cordis reply suggested a new signal window, test it through the gate:

```powershell
npm run propose -- .\runs\cordis_reply_demo_mixed_p03.txt
```

Then let SpectrumLens search for a better window by itself:

```powershell
npm run evolve
```

You should see each round print `ACCEPTED` or `REJECTED` with a reason. Then regenerate the acceptance evidence and look at the history:

```powershell
npm run benchmark
npm run history
```

Save to GitHub:

```powershell
git add -A
git commit -m "Evolve the signal window through the gate; refresh acceptance evidence"
git push
```

Your GitHub history now shows the harness evolving step by step, with evidence for each step.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `npm.ps1 cannot be loaded because running scripts is disabled` | Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, answer `Y`, and try again. |
| `npm` / `node` / `git` / `cordis-agent` is not recognized | Close PowerShell, open a new window, `cd $HOME\SpectrumLens`, and try again. |
| `Error [FILE_MISSING]` | Check that you're in the SpectrumLens folder (`cd $HOME\SpectrumLens`) and that the file name is right. |
| `npm run verify` says files are modified | Don't edit anything in `fixtures\`. To restore them, run `git checkout -- fixtures`. |
| The reply file is empty | Run the `cordis-agent ...` command again without the `\| Out-File ...` part. Copy what it prints into the reply file using Notepad, and save. |
| Cordis rejects a multi-line prompt | Use `cordis-agent ((Get-Content -Raw .\runs\<prompt file>) -replace "\r?\n", " ")` instead. |
| HTTP 503 from DeepSeek | Follow the course guide: retry later, or switch to GLM for that terminal. |
| `cordis:check` says FAIL | That's a finding, not a crash. Note it in `runs\NOTES.md` and use it for the improvement in Part 7a. |
