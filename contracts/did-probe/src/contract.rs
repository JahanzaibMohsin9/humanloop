#[cfg(not(feature = "library"))]
use cosmwasm_std::entry_point;
use cosmwasm_std::{
    to_json_binary, Binary, Deps, DepsMut, Env, MessageInfo, Response, StdError, StdResult,
};
use me_id_gate::{
    addr_from_pubkey, query_did, require_human, verify_adr36, GateError, KycLevel,
};
use thiserror::Error;

use crate::msg::{
    AddrResponse, CheckResponse, ConfigResponse, DidResponse, ExecuteMsg, InstantiateMsg,
    QueryMsg, SeatResponse,
};
use crate::state::{Config, CONFIG, SEATS};

#[derive(Error, Debug, PartialEq)]
pub enum ContractError {
    #[error("{0}")]
    Std(#[from] StdError),
    #[error("{0}")]
    Gate(#[from] GateError),
    #[error("invalid KYC level {0}")]
    InvalidLevel(u8),
    #[error("ME ID {did} already holds a seat ({holder})")]
    AlreadyRegistered { did: String, holder: String },
}

fn level(n: u8) -> Result<KycLevel, ContractError> {
    KycLevel::from_u8(n).ok_or(ContractError::InvalidLevel(n))
}

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn instantiate(
    deps: DepsMut,
    _env: Env,
    _info: MessageInfo,
    msg: InstantiateMsg,
) -> Result<Response, ContractError> {
    let min_level = level(msg.min_level)?;
    CONFIG.save(
        deps.storage,
        &Config {
            min_level,
            seats: 0,
        },
    )?;
    Ok(Response::new()
        .add_attribute("action", "instantiate")
        .add_attribute("min_level", msg.min_level.to_string()))
}

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn execute(
    deps: DepsMut,
    _env: Env,
    info: MessageInfo,
    msg: ExecuteMsg,
) -> Result<Response, ContractError> {
    match msg {
        ExecuteMsg::Register {} => {
            let mut cfg = CONFIG.load(deps.storage)?;
            let record = require_human(&deps.querier, info.sender.as_str(), cfg.min_level)?;
            if let Some(holder) = SEATS.may_load(deps.storage, &record.did)? {
                return Err(ContractError::AlreadyRegistered {
                    did: record.did,
                    holder: holder.into_string(),
                });
            }
            SEATS.save(deps.storage, &record.did, &info.sender)?;
            cfg.seats += 1;
            CONFIG.save(deps.storage, &cfg)?;
            Ok(Response::new()
                .add_attribute("action", "register")
                .add_attribute("did", record.did)
                .add_attribute("kyc_level", record.kyc_level.as_u8().to_string())
                .add_attribute("holder", info.sender))
        }
    }
}

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn query(deps: Deps, _env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Did { address } => {
            let record = query_did(&deps.querier, &address)
                .map_err(|e| StdError::generic_err(e.to_string()))?;
            to_json_binary(&DidResponse { record })
        }
        QueryMsg::CheckHuman { address, min_level } => {
            let res = level(min_level)
                .map_err(|e| StdError::generic_err(e.to_string()))
                .and_then(|lvl| Ok(require_human(&deps.querier, &address, lvl)));
            to_json_binary(&check(res?.map(|_| ())))
        }
        QueryMsg::AddrFromPubkey { pubkey } => {
            let address =
                addr_from_pubkey(&pubkey).map_err(|e| StdError::generic_err(e.to_string()))?;
            to_json_binary(&AddrResponse { address })
        }
        QueryMsg::VerifyAdr36 {
            signer,
            pubkey,
            data,
            signature,
        } => to_json_binary(&check(verify_adr36(
            deps.api, &signer, &pubkey, &data, &signature,
        ))),
        QueryMsg::Seat { did } => to_json_binary(&SeatResponse {
            holder: SEATS.may_load(deps.storage, &did)?,
        }),
        QueryMsg::Config {} => {
            let cfg = CONFIG.load(deps.storage)?;
            to_json_binary(&ConfigResponse {
                min_level: cfg.min_level.as_u8(),
                seats: cfg.seats,
            })
        }
    }
}

fn check(res: Result<(), GateError>) -> CheckResponse {
    match res {
        Ok(()) => CheckResponse {
            ok: true,
            error: None,
        },
        Err(e) => CheckResponse {
            ok: false,
            error: Some(e.to_string()),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use cosmwasm_std::from_json;
    use cosmwasm_std::testing::{mock_env, mock_info};
    use me_id_gate::testing::mock_dependencies_with_me_id;

    const ADV: &str = "me1advanced";
    const ADV_2ND_WALLET: &str = "me1advancedsecond";
    const REAL: &str = "me1realperson";
    const NONE: &str = "me1nobody";

    #[test]
    fn register_enforces_gate_and_one_seat_per_did() {
        let mut deps = mock_dependencies_with_me_id();
        deps.querier = deps
            .querier
            .with_human(ADV, "2001", KycLevel::Two)
            .with_human(REAL, "2002", KycLevel::One);
        instantiate(
            deps.as_mut(),
            mock_env(),
            mock_info("creator", &[]),
            InstantiateMsg { min_level: 2 },
        )
        .unwrap();

        fn reg(deps: DepsMut, who: &str) -> Result<Response, ContractError> {
            execute(deps, mock_env(), mock_info(who, &[]), ExecuteMsg::Register {})
        }

        assert!(reg(deps.as_mut(), ADV).is_ok());
        assert_eq!(
            reg(deps.as_mut(), ADV).unwrap_err(),
            ContractError::AlreadyRegistered {
                did: "2001".into(),
                holder: ADV.into()
            }
        );
        assert_eq!(
            reg(deps.as_mut(), REAL).unwrap_err(),
            ContractError::Gate(GateError::KycTooLow { have: 1, need: 2 })
        );
        assert!(matches!(
            reg(deps.as_mut(), NONE).unwrap_err(),
            ContractError::Gate(GateError::NotVerified { .. })
        ));

        // Re-KYC moves the DID to a new wallet: the old wallet is stale, and
        // the new wallet still can't take a second seat for the same DID.
        deps.querier.rekyc(ADV, ADV_2ND_WALLET);
        assert!(matches!(
            reg(deps.as_mut(), ADV).unwrap_err(),
            ContractError::Gate(GateError::StaleAddress { .. })
        ));
        assert!(matches!(
            reg(deps.as_mut(), ADV_2ND_WALLET).unwrap_err(),
            ContractError::AlreadyRegistered { .. }
        ));

        let cfg: ConfigResponse =
            from_json(query(deps.as_ref(), mock_env(), QueryMsg::Config {}).unwrap()).unwrap();
        assert_eq!(cfg.seats, 1);
        let seat: SeatResponse = from_json(
            query(
                deps.as_ref(),
                mock_env(),
                QueryMsg::Seat { did: "2001".into() },
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(seat.holder.unwrap().as_str(), ADV);
    }

    #[test]
    fn queries_report_without_failing() {
        let mut deps = mock_dependencies_with_me_id();
        deps.querier = deps.querier.with_human(REAL, "2002", KycLevel::One);

        let did: DidResponse = from_json(
            query(deps.as_ref(), mock_env(), QueryMsg::Did { address: REAL.into() }).unwrap(),
        )
        .unwrap();
        assert_eq!(did.record.unwrap().kyc_level, KycLevel::One);

        let none: DidResponse = from_json(
            query(deps.as_ref(), mock_env(), QueryMsg::Did { address: NONE.into() }).unwrap(),
        )
        .unwrap();
        assert!(none.record.is_none());

        let chk: CheckResponse = from_json(
            query(
                deps.as_ref(),
                mock_env(),
                QueryMsg::CheckHuman {
                    address: REAL.into(),
                    min_level: 2,
                },
            )
            .unwrap(),
        )
        .unwrap();
        assert!(!chk.ok);
        assert!(chk.error.unwrap().contains("below the required level 2"));

        assert!(query(
            deps.as_ref(),
            mock_env(),
            QueryMsg::CheckHuman {
                address: REAL.into(),
                min_level: 9
            }
        )
        .is_err());
    }
}
