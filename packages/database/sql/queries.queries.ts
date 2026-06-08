/** Types generated for queries found in "sql/queries.sql" */
import { PreparedQuery } from '@pgtyped/runtime';

export type NumberOrString = number | string;

/** 'UpsertCampaign' parameters type */
export interface IUpsertCampaignParams {
  contract_address: string;
  night_received: NumberOrString;
  price: NumberOrString;
  settlements: NumberOrString;
  status: string;
  target_tickets: NumberOrString;
  ticket_name: string;
  tickets_minted: NumberOrString;
  token_name: string;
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

const upsertCampaignIR: any = {"usedParamSet":{"contract_address":true,"price":true,"target_tickets":true,"status":true,"tickets_minted":true,"night_received":true,"settlements":true,"vault_value":true,"ticket_name":true,"token_name":true,"updated_height":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":209,"b":226}]},{"name":"price","required":true,"transform":{"type":"scalar"},"locs":[{"a":229,"b":235}]},{"name":"target_tickets","required":true,"transform":{"type":"scalar"},"locs":[{"a":238,"b":253}]},{"name":"status","required":true,"transform":{"type":"scalar"},"locs":[{"a":256,"b":263}]},{"name":"tickets_minted","required":true,"transform":{"type":"scalar"},"locs":[{"a":270,"b":285}]},{"name":"night_received","required":true,"transform":{"type":"scalar"},"locs":[{"a":288,"b":303}]},{"name":"settlements","required":true,"transform":{"type":"scalar"},"locs":[{"a":306,"b":318}]},{"name":"vault_value","required":true,"transform":{"type":"scalar"},"locs":[{"a":321,"b":333}]},{"name":"ticket_name","required":true,"transform":{"type":"scalar"},"locs":[{"a":340,"b":352}]},{"name":"token_name","required":true,"transform":{"type":"scalar"},"locs":[{"a":355,"b":366}]},{"name":"updated_height","required":true,"transform":{"type":"scalar"},"locs":[{"a":369,"b":384}]}],"statement":"INSERT INTO campaign (\n    contract_address, price, target_tickets, status,\n    tickets_minted, night_received, settlements, vault_value,\n    ticket_name, token_name, updated_height, updated_at\n) VALUES (\n    :contract_address!, :price!, :target_tickets!, :status!,\n    :tickets_minted!, :night_received!, :settlements!, :vault_value!,\n    :ticket_name!, :token_name!, :updated_height!, NOW()\n)\nON CONFLICT (contract_address) DO UPDATE SET\n    price          = EXCLUDED.price,\n    target_tickets = EXCLUDED.target_tickets,\n    status         = EXCLUDED.status,\n    tickets_minted = EXCLUDED.tickets_minted,\n    night_received = EXCLUDED.night_received,\n    settlements    = EXCLUDED.settlements,\n    vault_value    = EXCLUDED.vault_value,\n    ticket_name    = EXCLUDED.ticket_name,\n    token_name     = EXCLUDED.token_name,\n    updated_height = EXCLUDED.updated_height,\n    updated_at     = NOW()\nRETURNING contract_address"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO campaign (
 *     contract_address, price, target_tickets, status,
 *     tickets_minted, night_received, settlements, vault_value,
 *     ticket_name, token_name, updated_height, updated_at
 * ) VALUES (
 *     :contract_address!, :price!, :target_tickets!, :status!,
 *     :tickets_minted!, :night_received!, :settlements!, :vault_value!,
 *     :ticket_name!, :token_name!, :updated_height!, NOW()
 * )
 * ON CONFLICT (contract_address) DO UPDATE SET
 *     price          = EXCLUDED.price,
 *     target_tickets = EXCLUDED.target_tickets,
 *     status         = EXCLUDED.status,
 *     tickets_minted = EXCLUDED.tickets_minted,
 *     night_received = EXCLUDED.night_received,
 *     settlements    = EXCLUDED.settlements,
 *     vault_value    = EXCLUDED.vault_value,
 *     ticket_name    = EXCLUDED.ticket_name,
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
  contract_address: string;
  night_received: string;
  price: string;
  settlements: string;
  status: string;
  target_tickets: string;
  ticket_name: string;
  tickets_minted: string;
  token_name: string;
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
  contract_address: string;
  night_received: string;
  price: string;
  settlements: string;
  status: string;
  target_tickets: string;
  ticket_name: string;
  tickets_minted: string;
  token_name: string;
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


/** 'InsertSettlementSnapshot' parameters type */
export interface IInsertSettlementSnapshotParams {
  block_height: NumberOrString;
  contract_address: string;
  night_received: NumberOrString;
  settlements: NumberOrString;
  status: string;
  tickets_minted: NumberOrString;
}

/** 'InsertSettlementSnapshot' return type */
export interface IInsertSettlementSnapshotResult {
  id: number;
}

/** 'InsertSettlementSnapshot' query type */
export interface IInsertSettlementSnapshotQuery {
  params: IInsertSettlementSnapshotParams;
  result: IInsertSettlementSnapshotResult;
}

const insertSettlementSnapshotIR: any = {"usedParamSet":{"contract_address":true,"block_height":true,"settlements":true,"tickets_minted":true,"night_received":true,"status":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":137,"b":154}]},{"name":"block_height","required":true,"transform":{"type":"scalar"},"locs":[{"a":157,"b":170}]},{"name":"settlements","required":true,"transform":{"type":"scalar"},"locs":[{"a":173,"b":185}]},{"name":"tickets_minted","required":true,"transform":{"type":"scalar"},"locs":[{"a":188,"b":203}]},{"name":"night_received","required":true,"transform":{"type":"scalar"},"locs":[{"a":206,"b":221}]},{"name":"status","required":true,"transform":{"type":"scalar"},"locs":[{"a":224,"b":231}]}],"statement":"INSERT INTO settlement_snapshot (\n    contract_address, block_height, settlements, tickets_minted, night_received, status\n) VALUES (\n    :contract_address!, :block_height!, :settlements!, :tickets_minted!, :night_received!, :status!\n)\nON CONFLICT (contract_address, settlements) DO NOTHING\nRETURNING id"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO settlement_snapshot (
 *     contract_address, block_height, settlements, tickets_minted, night_received, status
 * ) VALUES (
 *     :contract_address!, :block_height!, :settlements!, :tickets_minted!, :night_received!, :status!
 * )
 * ON CONFLICT (contract_address, settlements) DO NOTHING
 * RETURNING id
 * ```
 */
export const insertSettlementSnapshot = new PreparedQuery<IInsertSettlementSnapshotParams,IInsertSettlementSnapshotResult>(insertSettlementSnapshotIR);


/** 'GetSettlements' parameters type */
export interface IGetSettlementsParams {
  contract_address: string;
  limit: NumberOrString;
  offset: NumberOrString;
}

/** 'GetSettlements' return type */
export interface IGetSettlementsResult {
  block_height: string;
  contract_address: string;
  id: number;
  night_received: string;
  observed_at: Date | null;
  settlements: string;
  status: string;
  tickets_minted: string;
}

/** 'GetSettlements' query type */
export interface IGetSettlementsQuery {
  params: IGetSettlementsParams;
  result: IGetSettlementsResult;
}

const getSettlementsIR: any = {"usedParamSet":{"contract_address":true,"limit":true,"offset":true},"params":[{"name":"contract_address","required":true,"transform":{"type":"scalar"},"locs":[{"a":59,"b":76}]},{"name":"limit","required":true,"transform":{"type":"scalar"},"locs":[{"a":110,"b":116}]},{"name":"offset","required":true,"transform":{"type":"scalar"},"locs":[{"a":125,"b":132}]}],"statement":"SELECT * FROM settlement_snapshot\nWHERE contract_address = :contract_address!\nORDER BY settlements DESC\nLIMIT :limit!\nOFFSET :offset!"};

/**
 * Query generated from SQL:
 * ```
 * SELECT * FROM settlement_snapshot
 * WHERE contract_address = :contract_address!
 * ORDER BY settlements DESC
 * LIMIT :limit!
 * OFFSET :offset!
 * ```
 */
export const getSettlements = new PreparedQuery<IGetSettlementsParams,IGetSettlementsResult>(getSettlementsIR);


