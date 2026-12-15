package com.realfiction.realcore.api;

public final class PlatformApiException extends RuntimeException {
  private final int statusCode;

  public PlatformApiException(String message, int statusCode) {
    super(message);
    this.statusCode = statusCode;
  }

  public int statusCode() {
    return statusCode;
  }

  /** Edge blocks, timeouts and throttling can clear without changing the batch. */
  public boolean permanentBatchRejection() {
    return statusCode >= 400 && statusCode < 500
        && statusCode != 403 && statusCode != 408 && statusCode != 429;
  }
}
