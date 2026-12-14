# ME support assistant pilot

This kit prepares a blinded comparison of two assistant configurations. No pilot results are claimed. The commands only read and write local files.

1. With Node 24 and `npm ci`, run `npm run pilot -- --template --run benchmark`. This creates `demo/pilot/private/benchmark/responses.json`. Use another run name for a fresh template. The command refuses to overwrite existing work. Keep this directory private.
2. Freeze both system prompts, versions and generation settings. Use the same public ME and HumanLoop documentation for each. Have each assistant answer [all 20 questions](questions.json) once. In `systems`, enter each name, version, generation settings as a string and exact system prompt. The first configuration supplies every `a` answer, the second supplies `b`. Enter the date as YYYY-MM-DD. Only use public, non-sensitive material. Review the criteria and minimum win percentage before voting. The default requires at least 55% of votes, a 95% prompt bootstrap lower bound above 50%, and three paid votes on every prompt. Incomplete coverage or an inconclusive result does not select a release.
3. Add at least three independent quality checks in `checks`. Each object needs `prompt`, `correct` and `incorrect` strings. Make these similar in style to the main questions. Keep the file private until closure.
4. Run `npm run pilot -- --run benchmark`. Save both printed digests. The kit creates `campaign.json` and a separate salted `reveal.json`. Keep both private until closure. Only import `campaign.json` into the app. In **New campaign**, choose **Import items or pilot kit** and select the generated `campaign.json`. Review the 24-hour window, three votes per prompt, one check per five tasks, 15 tasks per reviewer, reward, terms and assignee. Confirm the displayed commitment matches the command output. The app checks the draft input root and terms hash before funding. Keep the requester key backup. The import alone cannot fund a campaign.
5. For independent review, use separate requester, operator and approved arbiter accounts. In **Role separation**, explicitly select the approved arbiter and enable **Require three distinct addresses before funding** to check the selected roles. This optional UI check cannot prove independent ownership. If no separate arbiter is listed, disclose the shared role or arrange an allowlist update before launch. Keep the review campaign separate from the open demo.

6. After settlement and normal closure, open **Manage → Publish a committed model comparison**. Use `reveal.json` and optionally add the buyer's real decision. Only the requester key authorizes this one-time publication. Check the benchmark and download the pack. Raw system prompts stay local. Configuration strings, prompt hashes, model names and all revealed fields become public. Never put credentials in settings or upload responses.json.
7. The declaration proves what the requester committed to. No provider is attesting to the generation. The post-close decision is a requester statement outside the commitment. If there is no declaration, the dashboard leaves attribution unknown.

## Recruitment draft

Would you try a blind comparison of two ME support assistants? You’ll choose which reply is clearer and more accurate for up to 15 questions. The testnet rewards have no real value. Your responses, wallet and ME ID are publicly attributable. Please participate only if you accept those terms. Never send us a recovery phrase or private key.

## Evaluation plan

Invite at least five independent volunteers plus reserves. Do not use scripted answers. Aim for 60 non-gold votes across 20 prompts. Before enrollment, ask the requester to record which release decision the comparison will inform. Record recruitment separately from on-chain participation.

After settlement, close normally and reveal the checks. On the certificate page verify the published bundle, download the verified JSONL and use the evaluation report. Compare win rates and item bootstrap intervals, the fraction of first-position choices, agreement, rejection counts and testnet cost. Review split decisions for misleading answers. If the evidence is inconclusive, record that. A small convenience sample cannot establish general model superiority.

## Run notes

Record campaign ID and certificate link, input digest, models, settings, dates, requester, role separation, invited and completed participants, exclusions, paid labels, testnet spend and end-to-end duration. Attach an example disagreement and the requester's decision. Get consent before publishing names or quotes. Never count a testnet ID as proof of an independent human.
