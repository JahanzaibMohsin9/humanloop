# ME support assistant pilot

This kit prepares a blinded comparison of two assistant configurations. No pilot results are claimed. The commands only read and write local files.

1. Run `npm run pilot -- --template` from the repository root. The generated files live in the ignored `demo/pilot/private/` directory. Use a separate working copy per run.
2. Freeze both system prompts, versions and generation settings. Use the same public ME and HumanLoop documentation for each. Have each assistant answer [all 20 questions](questions.json) once. Record the two versions in `systems`, the date in `date` and the unedited outputs in `a` and `b` in `responses.json`. Remove any confidential content before use.
3. Add at least three independent quality checks in `checks`. Each object needs `prompt`, `correct` and `incorrect` strings. Make these similar in style to the main questions. Keep the file private until closure.
4. Run `npm run pilot`. Retain the printed input digest with the run notes. In **New campaign**, choose **Import items or pilot kit** and select the generated `campaign.json`. Review the 24-hour window, three votes per prompt, one check per five tasks, 15 tasks per reviewer, reward, terms and assignee. The import alone cannot fund a campaign.
5. For independent review, use separate requester, operator and approved arbiter accounts. If no separate arbiter is listed, disclose the shared role or arrange an allowlist update before launch. Keep the review campaign separate from the open demo.

## Recruitment draft

Would you try a blind comparison of two ME support assistants? You’ll choose which reply is clearer and more accurate for up to 15 questions. The testnet rewards have no real value. Your responses, wallet and ME ID are publicly attributable. Please participate only if you accept those terms. Never send us a recovery phrase or private key.

## Evaluation plan

Invite at least five independent volunteers plus reserves. Do not use scripted answers. Aim for 60 non-gold votes across 20 prompts. Before enrollment, ask the requester to record which release decision the comparison will inform. Record recruitment separately from on-chain participation.

After settlement, close normally and reveal the checks. On the certificate page verify the published bundle, download the verified JSONL and use the evaluation report. Compare win rates and item bootstrap intervals, the fraction of first-position choices, agreement, rejection counts and testnet cost. Review split decisions for misleading answers. If the evidence is inconclusive, record that. A small convenience sample cannot establish general model superiority.

## Run notes

Record campaign ID and certificate link, input digest, models, settings, dates, requester, role separation, invited and completed participants, exclusions, paid labels, testnet spend and end-to-end duration. Attach an example disagreement and the requester's decision. Get consent before publishing names or quotes. Never count a testnet ID as proof of an independent human.
