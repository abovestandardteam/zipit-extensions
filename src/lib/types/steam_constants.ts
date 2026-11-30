export enum AppId {
  CSGO = 730,
}

export enum ContextId {
  /** Main CS2 inventory. */
  PRIMARY = 2,
  /** Trade-protected items (e.g. skins listed on the market since Valve's Mar 2026 update). */
  PROTECTED = 16,
}

// IEconService/GetTradeOffers trade_offer_state
export enum TradeOfferState {
  Invalid = 1,
  Active = 2,
  Accepted = 3,
  Countered = 4,
  Expired = 5,
  Canceled = 6,
  Declined = 7,
  InvalidItems = 8,
  CreatedNeedsConfirmation = 9,
  CanceledBySecondFactor = 10,
  InEscrow = 11,
}

// IEconService/GetTradeHistory status
export enum TradeStatus {
  Init = 0,
  PreCommitted = 1,
  Committed = 2,
  Complete = 3,
  Failed = 4,
  PartialSupportRollback = 5,
  FullSupportRollback = 6,
  SupportRollbackSelective = 7,
  RollbackFailed = 8,
  RollbackAbandoned = 9,
  InEscrow = 10,
  EscrowRollback = 11,
}
