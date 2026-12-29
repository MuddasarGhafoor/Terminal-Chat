package com.terminalchat.background

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Connects again after the phone was started, and after an update of the app. */
class StartReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (ConnectionService.isEnabled(context)) {
      ConnectionService.start(context)
    }
  }
}
