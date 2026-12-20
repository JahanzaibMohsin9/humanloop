#[cfg(not(feature = "library"))]
use cosmwasm_std::entry_point;
use cosmwasm_std::{
    to_json_binary, Binary, Deps, DepsMut, Env, MessageInfo, Order, Response, StdResult, WasmQuery,
};
use cw_storage_plus::Bound;

use crate::error::GateContractError;
use crate::msg::{
    EligibilityResponse, ExecuteMsg, HumanLoopQueryMsg, InstantiateMsg, QueryMsg, ReleasesResponse,
};
use crate::state::{
    CertificateSnapshot, Config, ReleasePolicy, ReleaseRecord, ReleaseStatus, CONFIG, RELEASES,
};

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn instantiate(
    deps: DepsMut,
    _env: Env,
    _info: MessageInfo,
    msg: InstantiateMsg,
) -> Result<Response, GateContractError> {
    let humanloop_contract = deps.api.addr_validate(&msg.humanloop_contract)?;
    CONFIG.save(deps.storage, &Config { humanloop_contract: humanloop_contract.clone() })?;
    Ok(Response::new()
        .add_attribute("action", "instantiate")
        .add_attribute("humanloop_contract", humanloop_contract))
}

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn execute(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    msg: ExecuteMsg,
) -> Result<Response, GateContractError> {
    match msg {
        ExecuteMsg::RegisterRelease {
            release_id,
            model_name,
            candidate_hash,
            policy,
        } => exec_register(deps, env, info, release_id, model_name, candidate_hash, policy),
        ExecuteMsg::EvaluateRelease { release_id, cid } => {
            exec_evaluate(deps, env, info, release_id, cid)
        }
        ExecuteMsg::RevokeRelease { release_id } => exec_revoke(deps, info, release_id),
    }
}

fn validate_policy(p: &ReleasePolicy) -> Result<(), GateContractError> {
    if p.min_unique_humans == 0 {
        return Err(GateContractError::InvalidPolicy(
            "min_unique_humans must be >= 1".into(),
        ));
    }
    if p.min_labels == 0 {
        return Err(GateContractError::InvalidPolicy(
            "min_labels must be >= 1".into(),
        ));
    }
    if p.min_kyc_level == 0 || p.min_kyc_level > 5 {
        return Err(GateContractError::InvalidPolicy(
            "min_kyc_level must be in 1..=5".into(),
        ));
    }
    if p.max_rejection_rate_bps > 10_000 {
        return Err(GateContractError::InvalidPolicy(
            "max_rejection_rate_bps must be <= 10000".into(),
        ));
    }
    if p.max_single_human_share_bps == 0 || p.max_single_human_share_bps > 10_000 {
        return Err(GateContractError::InvalidPolicy(
            "max_single_human_share_bps must be in 1..=10000".into(),
        ));
    }
    if let Some(ref root) = p.expected_dataset_root {
        if root.len() != 32 {
            return Err(GateContractError::InvalidPolicy(
                "expected_dataset_root must be 32 bytes".into(),
            ));
        }
    }
    Ok(())
}

fn exec_register(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    release_id: String,
    model_name: String,
    candidate_hash: cosmwasm_std::HexBinary,
    policy: ReleasePolicy,
) -> Result<Response, GateContractError> {
    if release_id.is_empty() || release_id.len() > 64 {
        return Err(GateContractError::InvalidPolicy(
            "release_id must be 1..=64 bytes".into(),
        ));
    }
    if model_name.is_empty() || model_name.len() > 128 {
        return Err(GateContractError::InvalidPolicy(
            "model_name must be 1..=128 bytes".into(),
        ));
    }
    if candidate_hash.len() != 32 {
        return Err(GateContractError::InvalidPolicy(
            "candidate_hash must be 32 bytes (SHA-256)".into(),
        ));
    }
    validate_policy(&policy)?;
    if RELEASES.has(deps.storage, &release_id) {
        return Err(GateContractError::ReleaseExists(release_id));
    }

    let rec = ReleaseRecord {
        release_id: release_id.clone(),
        owner: info.sender.clone(),
        model_name: model_name.clone(),
        candidate_hash,
        policy,
        status: ReleaseStatus::Pending,
        created_at: env.block.time.seconds(),
        approved_at: None,
        approved_cid: None,
        certificate: None,
    };
    RELEASES.save(deps.storage, &release_id, &rec)?;

    Ok(Response::new()
        .add_attribute("action", "register_release")
        .add_attribute("release_id", release_id)
        .add_attribute("model_name", model_name)
        .add_attribute("owner", info.sender))
}

/// Pure, integer-only policy check over a HumanLoop Certificate.
pub fn check_policy(policy: &ReleasePolicy, cert: &CertificateSnapshot) -> Vec<String> {
    let mut failures = Vec::new();

    if cert.n_unique_humans < policy.min_unique_humans {
        failures.push(format!(
            "unique_humans {} < required {}",
            cert.n_unique_humans, policy.min_unique_humans
        ));
    }
    if cert.n_labels < policy.min_labels {
        failures.push(format!(
            "labels {} < required {}",
            cert.n_labels, policy.min_labels
        ));
    }
    if cert.min_kyc_level < policy.min_kyc_level {
        failures.push(format!(
            "kyc_level {} < required {}",
            cert.min_kyc_level, policy.min_kyc_level
        ));
    }
    if cert.rejection_rate_bps > policy.max_rejection_rate_bps {
        failures.push(format!(
            "rejection_rate_bps {} > max {}",
            cert.rejection_rate_bps, policy.max_rejection_rate_bps
        ));
    }
    if cert.n_labels == 0 {
        failures.push("dataset has zero paid labels".into());
    } else {
        // Check ceiling concentration: max_labels_per_human * 10000 / n_labels <= max_single_human_share_bps
        let lhs = (cert.max_labels_per_human as u128).saturating_mul(10_000);
        let rhs = (policy.max_single_human_share_bps as u128).saturating_mul(cert.n_labels as u128);
        if lhs > rhs {
            let share_bps = lhs / (cert.n_labels as u128);
            failures.push(format!(
                "single_human_share_bps {} > max {}",
                share_bps, policy.max_single_human_share_bps
            ));
        }
    }
    if policy.require_gold_revealed && !cert.gold_revealed {
        failures.push("gold set was not revealed on chain".into());
    }
    if policy.require_not_force_closed && cert.force_closed {
        failures.push("campaign was force-closed".into());
    }
    if cert.dataset_root.is_none() {
        failures.push("certificate has no dataset_root".into());
    }
    if let Some(ref expected) = policy.expected_dataset_root {
        match &cert.dataset_root {
            Some(actual) if actual == expected => {}
            _ => failures.push("dataset_root does not match expected_dataset_root".into()),
        }
    }

    failures
}

fn fetch_certificate(deps: Deps, cid: u64) -> StdResult<Option<CertificateSnapshot>> {
    let cfg = CONFIG.load(deps.storage)?;
    let query = WasmQuery::Smart {
        contract_addr: cfg.humanloop_contract.into_string(),
        msg: to_json_binary(&HumanLoopQueryMsg::Certificate { cid })?,
    };
    deps.querier.query(&query.into())
}

fn exec_evaluate(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    release_id: String,
    cid: u64,
) -> Result<Response, GateContractError> {
    let mut rec = RELEASES
        .may_load(deps.storage, &release_id)?
        .ok_or_else(|| GateContractError::ReleaseNotFound(release_id.clone()))?;

    if rec.owner != info.sender {
        return Err(GateContractError::Unauthorized);
    }
    match rec.status {
        ReleaseStatus::Pending => {}
        ReleaseStatus::Approved => {
            return Err(GateContractError::ReleaseFinalized(
                release_id,
                "approved".into(),
            ));
        }
        ReleaseStatus::Revoked => {
            return Err(GateContractError::ReleaseFinalized(
                release_id,
                "revoked".into(),
            ));
        }
    }

    let cert = fetch_certificate(deps.as_ref(), cid)?
        .ok_or(GateContractError::CertificateNotFound(cid))?;
    let failures = check_policy(&rec.policy, &cert);
    if !failures.is_empty() {
        return Err(GateContractError::PolicyRejected {
            cid,
            reasons: failures.join("; "),
        });
    }

    rec.status = ReleaseStatus::Approved;
    rec.approved_at = Some(env.block.time.seconds());
    rec.approved_cid = Some(cid);
    rec.certificate = Some(cert.clone());
    RELEASES.save(deps.storage, &release_id, &rec)?;

    let root_hex = cert
        .dataset_root
        .map(|r| r.to_hex())
        .unwrap_or_default();

    Ok(Response::new()
        .add_attribute("action", "approve_release")
        .add_attribute("release_id", release_id)
        .add_attribute("cid", cid.to_string())
        .add_attribute("unique_humans", cert.n_unique_humans.to_string())
        .add_attribute("labels", cert.n_labels.to_string())
        .add_attribute("dataset_root", root_hex))
}

fn exec_revoke(
    deps: DepsMut,
    info: MessageInfo,
    release_id: String,
) -> Result<Response, GateContractError> {
    let mut rec = RELEASES
        .may_load(deps.storage, &release_id)?
        .ok_or_else(|| GateContractError::ReleaseNotFound(release_id.clone()))?;
    if rec.owner != info.sender {
        return Err(GateContractError::Unauthorized);
    }
    if rec.status == ReleaseStatus::Revoked {
        return Err(GateContractError::ReleaseFinalized(
            release_id,
            "revoked".into(),
        ));
    }
    rec.status = ReleaseStatus::Revoked;
    RELEASES.save(deps.storage, &release_id, &rec)?;
    Ok(Response::new()
        .add_attribute("action", "revoke_release")
        .add_attribute("release_id", release_id))
}

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn query(deps: Deps, _env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Config {} => to_json_binary(&CONFIG.load(deps.storage)?),
        QueryMsg::Release { release_id } => {
            to_json_binary(&RELEASES.may_load(deps.storage, &release_id)?)
        }
        QueryMsg::Releases { start_after, limit } => {
            let limit = limit.unwrap_or(50).min(100) as usize;
            let start = start_after.as_deref().map(Bound::exclusive);
            let releases: Vec<ReleaseRecord> = RELEASES
                .range(deps.storage, start, None, Order::Ascending)
                .take(limit)
                .map(|r| r.map(|(_, v)| v))
                .collect::<StdResult<_>>()?;
            to_json_binary(&ReleasesResponse { releases })
        }
        QueryMsg::CheckEligibility { release_id, cid } => {
            let rec = RELEASES.load(deps.storage, &release_id)?;
            let cert = fetch_certificate(deps, cid)?;
            let resp = match cert {
                None => EligibilityResponse {
                    eligible: false,
                    failures: vec![format!("certificate for campaign {cid} not found")],
                    certificate: None,
                },
                Some(c) => {
                    let failures = check_policy(&rec.policy, &c);
                    EligibilityResponse {
                        eligible: failures.is_empty(),
                        failures,
                        certificate: Some(c),
                    }
                }
            };
            to_json_binary(&resp)
        }
    }
}
