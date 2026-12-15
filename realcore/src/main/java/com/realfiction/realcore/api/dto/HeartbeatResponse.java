package com.realfiction.realcore.api.dto;

public final class HeartbeatResponse {
  public boolean ok;
  public boolean conflict;
  public String activeInstance;
  public String activeSince;
  public int heartbeatIntervalSeconds;
}
