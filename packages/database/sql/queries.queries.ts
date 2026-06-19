/** Types generated for queries found in "sql/queries.sql" */
import { PreparedQuery } from '@pgtyped/runtime';

export type NumberOrString = number | string;

/** 'UpsertCampaign' parameters type */
export interface IUpsertCampaignParams {
  cancel_count: NumberOrString;
  contract_address: string;
  exchange_count: NumberOrString;
  night_mode: number;
  night_received: NumberOrString;
  price: NumberOrString;
  status: string;
  target_tokens: NumberOrString;
  threshold90: NumberOrString;
  token_name: string;
  tokens_sold: NumberOrString;
  updated_height: NumberOrString;
  vault_value: NumberOrString;
}

/** 'UpsertCampaign' return type */
export interface IUpsertCampaignResult {
  contract_address: string;
}

/** 'UpsertCampaign' query type */
export interface IUpsertCampaignQuery {
  params: IUpsertCampaignParams;
  result: IUpsertCampaignResult;
}

const upsertCampaignIR: any = {"usedParamSet":{"contract_address":true,"price":true,"target_tokens":true,"threshold90":true,"status":true,"night_mode":true,"tokens_sold":true,"night_received":true,"exchange_count":true,"cancel_count":true,"vault_value":true,"token_name":true,"updated_height":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":234,"b":251}]},{"name":"price","required":true,"transform":{"type":"scalar"},"locs":[{"a":254,"b":260}]},{"name":"target_tokens","required":true,"transform":{"type":"scalar"},"locs":[{"a":263,"b":277}]},{"name":"threshold90","required":true,"transform":{"type":"scalar"},"locs":[{"a":280,"b":292}]},{"name":"status","required":true,"transform":{"type":"scalar"},"locs":[{"a":295,"b":302}]},{"name":"night_mode","required":true,"transform":{"type":"scalar"},"locs":[{"a":305,"b":316}]},{"name":"tokens_sold","required":true,"transform":{"type":"scalar"},"locs":[{"a":323,"b":335}]},{"name":"night_received","required":true,"transform":{"type":"scalar"},"locs":[{"a":338,"b":353}]},{"name":"exchange_count","required":true,"transform":{"type":"scalar"},"locs":[{"a":356,"b":371}]},{"name":"cancel_count","required":true,"transform":{"type":"scalar"},"locs":[{"a":374,"b":387}]},{"name":"vault_value","required":true,"transform":{"type":"scalar"},"locs":[{"a":390,"b":402}]},{"name":"token_name","required":true,"transform":{"type":"scalar"},"locs":[{"a":409,"b":420}]},{"name":"updated_height","required":true,"transform":{"type":"scalar"},"locs":[{"a":423,"b":438}]}],"statement":"INSERT INTO campaign (\n    contract_address, price, target_tokens, threshold90, status, night_mode,\n    tokens_sold, night_received, exchange_count, cancel_count, vault_value,\n    token_name, updated_height, updated_at\n) VALUES (\n    :contract_address!, :price!, :target_tokens!, :threshold90!, :status!, :night_mode!,\n    :tokens_sold!, :night_received!, :exchange_count!, :cancel_count!, :vault_value!,\n    :token_name!, :updated_height!, NOW()\n)\nON CONFLICT (contract_address) DO UPDATE SET\n    price          = EXCLUDED.price,\n    target_tokens  = EXCLUDED.target_tokens,\n    threshold90    = EXCLUDED.threshold90,\n    status         = EXCLUDED.status,\n    night_mode     = EXCLUDED.night_mode,\n    tokens_sold    = EXCLUDED.tokens_sold,\n    night_received = EXCLUDED.night_received,\n    exchange_count = EXCLUDED.exchange_count,\n    cancel_count   = EXCLUDED.cancel_count,\n    vault_value    = EXCLUDED.vault_value,\n    token_name     = EXCLUDED.token_name,\n    updated_height = EXCLUDED.updated_height,\n    updated_at     = NOW()\nRETURNING contract_address"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO campaign (
 *     contract_address, price, target_tokens, threshold90, status, night_mode,
 *     tokens_sold, night_received, exchange_count, cancel_count, vault_value,
 *     token_name, updated_height, updated_at
 * ) VALUES (
 *     :contract_address!, :price!, :target_tokens!, :threshold90!, :status!, :night_mode!,
 *     :tokens_sold!, :night_received!, :exchange_count!, :cancel_count!, :vault_value!,
 *     :token_name!, :updated_height!, NOW()
 * )
 * ON CONFLICT (contract_address) DO UPDATE SET
 *     price          = EXCLUDED.price,
 *     target_tokens  = EXCLUDED.target_tokens,
 *     threshold90    = EXCLUDED.threshold90,
 *     status         = EXCLUDED.status,
 *     night_mode     = EXCLUDED.night_mode,
 *     tokens_sold    = EXCLUDED.tokens_sold,
 *     night_received = EXCLUDED.night_received,
 *     exchange_count = EXCLUDED.exchange_count,
 *     cancel_count   = EXCLUDED.cancel_count,
 *     vault_value    = EXCLUDED.vault_value,
 *     token_name     = EXCLUDED.token_name,
 *     updated_height = EXCLUDED.updated_height,
 *     updated_at     = NOW()
 * RETURNING contract_address
 * ```
 */
export const upsertCampaign = new PreparedQuery<IUpsertCampaignParams,IUpsertCampaignResult>(upsertCampaignIR);


/** 'GetCampaign' parameters type */
export interface IGetCampaignParams {
  contract_address: string;
}

/** 'GetCampaign' return type */
export interface IGetCampaignResult {
  cancel_count: string;
  contract_address: string;
  exchange_count: string;
  night_mode: number;
  night_received: string;
  price: string;
  status: string;
  target_tokens: string;
  threshold90: string;
  token_name: string;
  tokens_sold: string;
  updated_at: Date | null;
  updated_height: string;
  vault_value: string;
}

/** 'GetCampaign' query type */
export interface IGetCampaignQuery {
  params: IGetCampaignParams;
  result: IGetCampaignResult;
}

const getCampaignIR: any = {"usedParamSet":{"contract_address":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":48,"b":65}]}],"statement":"SELECT * FROM campaign WHERE contract_address = :contract_address!"};

/**
 * Query generated from SQL:
 * ```
 * SELECT * FROM campaign WHERE contract_address = :contract_address!
 * ```
 */
export const getCampaign = new PreparedQuery<IGetCampaignParams,IGetCampaignResult>(getCampaignIR);


/** 'GetCampaigns' parameters type */
export type IGetCampaignsParams = void;

/** 'GetCampaigns' return type */
export interface IGetCampaignsResult {
  cancel_count: string;
  contract_address: string;
  exchange_count: string;
  night_mode: number;
  night_received: string;
  price: string;
  status: string;
  target_tokens: string;
  threshold90: string;
  token_name: string;
  tokens_sold: string;
  updated_at: Date | null;
  updated_height: string;
  vault_value: string;
}

/** 'GetCampaigns' query type */
export interface IGetCampaignsQuery {
  params: IGetCampaignsParams;
  result: IGetCampaignsResult;
}

const getCampaignsIR: any = {"usedParamSet":{},"params":[],"statement":"SELECT * FROM campaign ORDER BY updated_at DESC"};

/**
 * Query generated from SQL:
 * ```
 * SELECT * FROM campaign ORDER BY updated_at DESC
 * ```
 */
export const getCampaigns = new PreparedQuery<IGetCampaignsParams,IGetCampaignsResult>(getCampaignsIR);


/** 'InsertExchangeSnapshot' parameters type */
export interface IInsertExchangeSnapshotParams {
  block_height: NumberOrString;
  contract_address: string;
  exchange_count: NumberOrString;
  night_received: NumberOrString;
  status: string;
  tokens_sold: NumberOrString;
}

/** 'InsertExchangeSnapshot' return type */
export interface IInsertExchangeSnapshotResult {
  id: number;
}

/** 'InsertExchangeSnapshot' query type */
export interface IInsertExchangeSnapshotQuery {
  params: IInsertExchangeSnapshotParams;
  result: IInsertExchangeSnapshotResult;
}

const insertExchangeSnapshotIR: any = {"usedParamSet":{"contract_address":true,"block_height":true,"exchange_count":true,"tokens_sold":true,"night_received":true,"status":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":135,"b":152}]},{"name":"block_height","required":true,"transform":{"type":"scalar"},"locs":[{"a":155,"b":168}]},{"name":"exchange_count","required":true,"transform":{"type":"scalar"},"locs":[{"a":171,"b":186}]},{"name":"tokens_sold","required":true,"transform":{"type":"scalar"},"locs":[{"a":189,"b":201}]},{"name":"night_received","required":true,"transform":{"type":"scalar"},"locs":[{"a":204,"b":219}]},{"name":"status","required":true,"transform":{"type":"scalar"},"locs":[{"a":222,"b":229}]}],"statement":"INSERT INTO exchange_snapshot (\n    contract_address, block_height, exchange_count, tokens_sold, night_received, status\n) VALUES (\n    :contract_address!, :block_height!, :exchange_count!, :tokens_sold!, :night_received!, :status!\n)\nON CONFLICT (contract_address, exchange_count) DO NOTHING\nRETURNING id"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO exchange_snapshot (
 *     contract_address, block_height, exchange_count, tokens_sold, night_received, status
 * ) VALUES (
 *     :contract_address!, :block_height!, :exchange_count!, :tokens_sold!, :night_received!, :status!
 * )
 * ON CONFLICT (contract_address, exchange_count) DO NOTHING
 * RETURNING id
 * ```
 */
export const insertExchangeSnapshot = new PreparedQuery<IInsertExchangeSnapshotParams,IInsertExchangeSnapshotResult>(insertExchangeSnapshotIR);


/** 'GetExchanges' parameters type */
export interface IGetExchangesParams {
  contract_address: string;
  limit: NumberOrString;
  offset: NumberOrString;
}

/** 'GetExchanges' return type */
export interface IGetExchangesResult {
  block_height: string;
  contract_address: string;
  exchange_count: string;
  id: number;
  night_received: string;
  observed_at: Date | null;
  status: string;
  tokens_sold: string;
}

/** 'GetExchanges' query type */
export interface IGetExchangesQuery {
  params: IGetExchangesParams;
  result: IGetExchangesResult;
}

const getExchangesIR: any = {"usedParamSet":{"contract_address":true,"limit":true,"offset":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":57,"b":74}]},{"name":"limit","required":true,"transform":{"type":"scalar"},"locs":[{"a":111,"b":117}]},{"name":"offset","required":true,"transform":{"type":"scalar"},"locs":[{"a":126,"b":133}]}],"statement":"SELECT * FROM exchange_snapshot\nWHERE contract_address = :contract_address!\nORDER BY exchange_count DESC\nLIMIT :limit!\nOFFSET :offset!"};

/**
 * Query generated from SQL:
 * ```
 * SELECT * FROM exchange_snapshot
 * WHERE contract_address = :contract_address!
 * ORDER BY exchange_count DESC
 * LIMIT :limit!
 * OFFSET :offset!
 * ```
 */
export const getExchanges = new PreparedQuery<IGetExchangesParams,IGetExchangesResult>(getExchangesIR);


/** 'InsertTrackedContract' parameters type */
export interface IInsertTrackedContractParams {
  contract_address: string;
  label: string;
}

/** 'InsertTrackedContract' return type */
export interface IInsertTrackedContractResult {
  contract_address: string;
}

/** 'InsertTrackedContract' query type */
export interface IInsertTrackedContractQuery {
  params: IInsertTrackedContractParams;
  result: IInsertTrackedContractResult;
}

const insertTrackedContractIR: any = {"usedParamSet":{"contract_address":true,"label":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":64,"b":81}]},{"name":"label","required":true,"transform":{"type":"scalar"},"locs":[{"a":84,"b":90}]}],"statement":"INSERT INTO tracked_contracts (contract_address, label)\nVALUES (:contract_address!, :label!)\nON CONFLICT (contract_address) DO UPDATE SET label = EXCLUDED.label\nRETURNING contract_address"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO tracked_contracts (contract_address, label)
 * VALUES (:contract_address!, :label!)
 * ON CONFLICT (contract_address) DO UPDATE SET label = EXCLUDED.label
 * RETURNING contract_address
 * ```
 */
export const insertTrackedContract = new PreparedQuery<IInsertTrackedContractParams,IInsertTrackedContractResult>(insertTrackedContractIR);


/** 'GetTrackedContracts' parameters type */
export type IGetTrackedContractsParams = void;

/** 'GetTrackedContracts' return type */
export interface IGetTrackedContractsResult {
  added_at: Date | null;
  contract_address: string;
  label: string;
}

/** 'GetTrackedContracts' query type */
export interface IGetTrackedContractsQuery {
  params: IGetTrackedContractsParams;
  result: IGetTrackedContractsResult;
}

const getTrackedContractsIR: any = {"usedParamSet":{},"params":[],"statement":"SELECT * FROM tracked_contracts ORDER BY added_at ASC"};

/**
 * Query generated from SQL:
 * ```
 * SELECT * FROM tracked_contracts ORDER BY added_at ASC
 * ```
 */
export const getTrackedContracts = new PreparedQuery<IGetTrackedContractsParams,IGetTrackedContractsResult>(getTrackedContractsIR);


/** 'DeleteTrackedContract' parameters type */
export interface IDeleteTrackedContractParams {
  contract_address: string;
}

/** 'DeleteTrackedContract' return type */
export interface IDeleteTrackedContractResult {
  contract_address: string;
}

/** 'DeleteTrackedContract' query type */
export interface IDeleteTrackedContractQuery {
  params: IDeleteTrackedContractParams;
  result: IDeleteTrackedContractResult;
}

const deleteTrackedContractIR: any = {"usedParamSet":{"contract_address":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":55,"b":72}]}],"statement":"DELETE FROM tracked_contracts WHERE contract_address = :contract_address!\nRETURNING contract_address"};

/**
 * Query generated from SQL:
 * ```
 * DELETE FROM tracked_contracts WHERE contract_address = :contract_address!
 * RETURNING contract_address
 * ```
 */
export const deleteTrackedContract = new PreparedQuery<IDeleteTrackedContractParams,IDeleteTrackedContractResult>(deleteTrackedContractIR);


/** 'InsertSpentNullifier' parameters type */
export interface IInsertSpentNullifierParams {
  height: NumberOrString;
  nullifier: string;
}

/** 'InsertSpentNullifier' return type */
export type IInsertSpentNullifierResult = void;

/** 'InsertSpentNullifier' query type */
export interface IInsertSpentNullifierQuery {
  params: IInsertSpentNullifierParams;
  result: IInsertSpentNullifierResult;
}

const insertSpentNullifierIR: any = {"usedParamSet":{"nullifier":true,"height":true},"params":[{"name":"nullifier","required":true,"transform":{"type":"scalar"},"locs":[{"a":57,"b":67}]},{"name":"height","required":true,"transform":{"type":"scalar"},"locs":[{"a":70,"b":77}]}],"statement":"INSERT INTO spent_nullifiers (nullifier, height)\nVALUES (:nullifier!, :height!)\nON CONFLICT (nullifier) DO NOTHING"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO spent_nullifiers (nullifier, height)
 * VALUES (:nullifier!, :height!)
 * ON CONFLICT (nullifier) DO NOTHING
 * ```
 */
export const insertSpentNullifier = new PreparedQuery<IInsertSpentNullifierParams,IInsertSpentNullifierResult>(insertSpentNullifierIR);


/** 'IsNullifierSpent' parameters type */
export interface IIsNullifierSpentParams {
  nullifier: string;
}

/** 'IsNullifierSpent' return type */
export interface IIsNullifierSpentResult {
  nullifier: string;
}

/** 'IsNullifierSpent' query type */
export interface IIsNullifierSpentQuery {
  params: IIsNullifierSpentParams;
  result: IIsNullifierSpentResult;
}

const isNullifierSpentIR: any = {"usedParamSet":{"nullifier":true},"params":[{"name":"nullifier","required":true,"transform":{"type":"scalar"},"locs":[{"a":57,"b":67}]}],"statement":"SELECT nullifier FROM spent_nullifiers WHERE nullifier = :nullifier! LIMIT 1"};

/**
 * Query generated from SQL:
 * ```
 * SELECT nullifier FROM spent_nullifiers WHERE nullifier = :nullifier! LIMIT 1
 * ```
 */
export const isNullifierSpent = new PreparedQuery<IIsNullifierSpentParams,IIsNullifierSpentResult>(isNullifierSpentIR);


/** 'UpsertKnownRoot' parameters type */
export interface IUpsertKnownRootParams {
  height: NumberOrString;
  last_seen_ms: NumberOrString;
  root: string;
}

/** 'UpsertKnownRoot' return type */
export type IUpsertKnownRootResult = void;

/** 'UpsertKnownRoot' query type */
export interface IUpsertKnownRootQuery {
  params: IUpsertKnownRootParams;
  result: IUpsertKnownRootResult;
}

const upsertKnownRootIR: any = {"usedParamSet":{"root":true,"height":true,"last_seen_ms":true},"params":[{"name":"root","required":true,"transform":{"type":"scalar"},"locs":[{"a":61,"b":66}]},{"name":"height","required":true,"transform":{"type":"scalar"},"locs":[{"a":69,"b":76}]},{"name":"last_seen_ms","required":true,"transform":{"type":"scalar"},"locs":[{"a":79,"b":92}]}],"statement":"INSERT INTO known_roots (root, height, last_seen_ms)\nVALUES (:root!, :height!, :last_seen_ms!)\nON CONFLICT (root) DO UPDATE SET last_seen_ms = EXCLUDED.last_seen_ms, height = EXCLUDED.height"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO known_roots (root, height, last_seen_ms)
 * VALUES (:root!, :height!, :last_seen_ms!)
 * ON CONFLICT (root) DO UPDATE SET last_seen_ms = EXCLUDED.last_seen_ms, height = EXCLUDED.height
 * ```
 */
export const upsertKnownRoot = new PreparedQuery<IUpsertKnownRootParams,IUpsertKnownRootResult>(upsertKnownRootIR);


/** 'IsKnownRoot' parameters type */
export interface IIsKnownRootParams {
  root: string;
}

/** 'IsKnownRoot' return type */
export interface IIsKnownRootResult {
  root: string;
}

/** 'IsKnownRoot' query type */
export interface IIsKnownRootQuery {
  params: IIsKnownRootParams;
  result: IIsKnownRootResult;
}

const isKnownRootIR: any = {"usedParamSet":{"root":true},"params":[{"name":"root","required":true,"transform":{"type":"scalar"},"locs":[{"a":42,"b":47}]}],"statement":"SELECT root FROM known_roots WHERE root = :root! LIMIT 1"};

/**
 * Query generated from SQL:
 * ```
 * SELECT root FROM known_roots WHERE root = :root! LIMIT 1
 * ```
 */
export const isKnownRoot = new PreparedQuery<IIsKnownRootParams,IIsKnownRootResult>(isKnownRootIR);


/** 'PruneKnownRoots' parameters type */
export interface IPruneKnownRootsParams {
  cutoff_ms: NumberOrString;
}

/** 'PruneKnownRoots' return type */
export type IPruneKnownRootsResult = void;

/** 'PruneKnownRoots' query type */
export interface IPruneKnownRootsQuery {
  params: IPruneKnownRootsParams;
  result: IPruneKnownRootsResult;
}

const pruneKnownRootsIR: any = {"usedParamSet":{"cutoff_ms":true},"params":[{"name":"cutoff_ms","required":true,"transform":{"type":"scalar"},"locs":[{"a":45,"b":55}]}],"statement":"DELETE FROM known_roots WHERE last_seen_ms < :cutoff_ms!"};

/**
 * Query generated from SQL:
 * ```
 * DELETE FROM known_roots WHERE last_seen_ms < :cutoff_ms!
 * ```
 */
export const pruneKnownRoots = new PreparedQuery<IPruneKnownRootsParams,IPruneKnownRootsResult>(pruneKnownRootsIR);


/** 'InsertOffer' parameters type */
export interface IInsertOfferParams {
  buyer_address?: string | null | void;
  contract_address: string;
  id: string;
  night: NumberOrString;
  proven_tx: string;
  tokens: NumberOrString;
}

/** 'InsertOffer' return type */
export interface IInsertOfferResult {
  id: string;
}

/** 'InsertOffer' query type */
export interface IInsertOfferQuery {
  params: IInsertOfferParams;
  result: IInsertOfferResult;
}

const insertOfferIR: any = {"usedParamSet":{"id":true,"contract_address":true,"tokens":true,"night":true,"proven_tx":true,"buyer_address":true},"params":[{"name":"id","required":true,"transform":{"type":"scalar"},"locs":[{"a":99,"b":102}]},{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":105,"b":122}]},{"name":"tokens","required":true,"transform":{"type":"scalar"},"locs":[{"a":125,"b":132}]},{"name":"night","required":true,"transform":{"type":"scalar"},"locs":[{"a":135,"b":141}]},{"name":"proven_tx","required":true,"transform":{"type":"scalar"},"locs":[{"a":144,"b":154}]},{"name":"buyer_address","required":false,"transform":{"type":"scalar"},"locs":[{"a":157,"b":170}]}],"statement":"INSERT INTO offers (id, contract_address, tokens, night, proven_tx, buyer_address, status)\nVALUES (:id!, :contract_address!, :tokens!, :night!, :proven_tx!, :buyer_address, 'pending')\nRETURNING id"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO offers (id, contract_address, tokens, night, proven_tx, buyer_address, status)
 * VALUES (:id!, :contract_address!, :tokens!, :night!, :proven_tx!, :buyer_address, 'pending')
 * RETURNING id
 * ```
 */
export const insertOffer = new PreparedQuery<IInsertOfferParams,IInsertOfferResult>(insertOfferIR);


/** 'InsertOfferNullifier' parameters type */
export interface IInsertOfferNullifierParams {
  nullifier: string;
  offer_id: string;
}

/** 'InsertOfferNullifier' return type */
export interface IInsertOfferNullifierResult {
  nullifier: string;
}

/** 'InsertOfferNullifier' query type */
export interface IInsertOfferNullifierQuery {
  params: IInsertOfferNullifierParams;
  result: IInsertOfferNullifierResult;
}

const insertOfferNullifierIR: any = {"usedParamSet":{"nullifier":true,"offer_id":true},"params":[{"name":"nullifier","required":true,"transform":{"type":"scalar"},"locs":[{"a":59,"b":69}]},{"name":"offer_id","required":true,"transform":{"type":"scalar"},"locs":[{"a":72,"b":81}]}],"statement":"INSERT INTO offer_nullifiers (nullifier, offer_id)\nVALUES (:nullifier!, :offer_id!)\nON CONFLICT (nullifier) DO NOTHING\nRETURNING nullifier"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO offer_nullifiers (nullifier, offer_id)
 * VALUES (:nullifier!, :offer_id!)
 * ON CONFLICT (nullifier) DO NOTHING
 * RETURNING nullifier
 * ```
 */
export const insertOfferNullifier = new PreparedQuery<IInsertOfferNullifierParams,IInsertOfferNullifierResult>(insertOfferNullifierIR);


/** 'GetPendingOffers' parameters type */
export interface IGetPendingOffersParams {
  contract_address: string;
}

/** 'GetPendingOffers' return type */
export interface IGetPendingOffersResult {
  buyer_address: string | null;
  contract_address: string;
  created_at: Date;
  id: string;
  night: string;
  proven_tx: string;
  tokens: string;
}

/** 'GetPendingOffers' query type */
export interface IGetPendingOffersQuery {
  params: IGetPendingOffersParams;
  result: IGetPendingOffersResult;
}

const getPendingOffersIR: any = {"usedParamSet":{"contract_address":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":118,"b":135}]}],"statement":"SELECT id, contract_address, tokens, night, proven_tx, buyer_address, created_at\nFROM offers\nWHERE contract_address = :contract_address! AND status = 'pending'\nORDER BY created_at ASC"};

/**
 * Query generated from SQL:
 * ```
 * SELECT id, contract_address, tokens, night, proven_tx, buyer_address, created_at
 * FROM offers
 * WHERE contract_address = :contract_address! AND status = 'pending'
 * ORDER BY created_at ASC
 * ```
 */
export const getPendingOffers = new PreparedQuery<IGetPendingOffersParams,IGetPendingOffersResult>(getPendingOffersIR);


/** 'DeleteOfferByNullifier' parameters type */
export interface IDeleteOfferByNullifierParams {
  nullifier: string;
}

/** 'DeleteOfferByNullifier' return type */
export interface IDeleteOfferByNullifierResult {
  id: string;
}

/** 'DeleteOfferByNullifier' query type */
export interface IDeleteOfferByNullifierQuery {
  params: IDeleteOfferByNullifierParams;
  result: IDeleteOfferByNullifierResult;
}

const deleteOfferByNullifierIR: any = {"usedParamSet":{"nullifier":true},"params":[{"name":"nullifier","required":true,"transform":{"type":"scalar"},"locs":[{"a":88,"b":98}]}],"statement":"DELETE FROM offers\nWHERE id IN (SELECT offer_id FROM offer_nullifiers WHERE nullifier = :nullifier!)\nRETURNING id"};

/**
 * Query generated from SQL:
 * ```
 * DELETE FROM offers
 * WHERE id IN (SELECT offer_id FROM offer_nullifiers WHERE nullifier = :nullifier!)
 * RETURNING id
 * ```
 */
export const deleteOfferByNullifier = new PreparedQuery<IDeleteOfferByNullifierParams,IDeleteOfferByNullifierResult>(deleteOfferByNullifierIR);


/** 'DeleteOffer' parameters type */
export interface IDeleteOfferParams {
  id: string;
}

/** 'DeleteOffer' return type */
export interface IDeleteOfferResult {
  id: string;
}

/** 'DeleteOffer' query type */
export interface IDeleteOfferQuery {
  params: IDeleteOfferParams;
  result: IDeleteOfferResult;
}

const deleteOfferIR: any = {"usedParamSet":{"id":true},"params":[{"name":"id","required":true,"transform":{"type":"scalar"},"locs":[{"a":30,"b":33}]}],"statement":"DELETE FROM offers WHERE id = :id!\nRETURNING id"};

/**
 * Query generated from SQL:
 * ```
 * DELETE FROM offers WHERE id = :id!
 * RETURNING id
 * ```
 */
export const deleteOffer = new PreparedQuery<IDeleteOfferParams,IDeleteOfferResult>(deleteOfferIR);


/** 'MarkBatchStarted' parameters type */
export interface IMarkBatchStartedParams {
  contract_address: string;
}

/** 'MarkBatchStarted' return type */
export interface IMarkBatchStartedResult {
  contract_address: string;
}

/** 'MarkBatchStarted' query type */
export interface IMarkBatchStartedQuery {
  params: IMarkBatchStartedParams;
  result: IMarkBatchStartedResult;
}

const markBatchStartedIR: any = {"usedParamSet":{"contract_address":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":51,"b":68}]}],"statement":"INSERT INTO batch_state (contract_address)\nVALUES (:contract_address!)\nON CONFLICT (contract_address) DO NOTHING\nRETURNING contract_address"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO batch_state (contract_address)
 * VALUES (:contract_address!)
 * ON CONFLICT (contract_address) DO NOTHING
 * RETURNING contract_address
 * ```
 */
export const markBatchStarted = new PreparedQuery<IMarkBatchStartedParams,IMarkBatchStartedResult>(markBatchStartedIR);


/** 'IsBatchStarted' parameters type */
export interface IIsBatchStartedParams {
  contract_address: string;
}

/** 'IsBatchStarted' return type */
export interface IIsBatchStartedResult {
  contract_address: string;
}

/** 'IsBatchStarted' query type */
export interface IIsBatchStartedQuery {
  params: IIsBatchStartedParams;
  result: IIsBatchStartedResult;
}

const isBatchStartedIR: any = {"usedParamSet":{"contract_address":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":66,"b":83}]}],"statement":"SELECT contract_address FROM batch_state WHERE contract_address = :contract_address! LIMIT 1"};

/**
 * Query generated from SQL:
 * ```
 * SELECT contract_address FROM batch_state WHERE contract_address = :contract_address! LIMIT 1
 * ```
 */
export const isBatchStarted = new PreparedQuery<IIsBatchStartedParams,IIsBatchStartedResult>(isBatchStartedIR);


/** 'DeleteBatchState' parameters type */
export interface IDeleteBatchStateParams {
  contract_address: string;
}

/** 'DeleteBatchState' return type */
export interface IDeleteBatchStateResult {
  contract_address: string;
}

/** 'DeleteBatchState' query type */
export interface IDeleteBatchStateQuery {
  params: IDeleteBatchStateParams;
  result: IDeleteBatchStateResult;
}

const deleteBatchStateIR: any = {"usedParamSet":{"contract_address":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":49,"b":66}]}],"statement":"DELETE FROM batch_state WHERE contract_address = :contract_address!\nRETURNING contract_address"};

/**
 * Query generated from SQL:
 * ```
 * DELETE FROM batch_state WHERE contract_address = :contract_address!
 * RETURNING contract_address
 * ```
 */
export const deleteBatchState = new PreparedQuery<IDeleteBatchStateParams,IDeleteBatchStateResult>(deleteBatchStateIR);


