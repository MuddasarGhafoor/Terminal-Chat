package com.terminalchat.background

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val ON_WAKE = "onWake"

/** Switches the service on and off that keeps the app connected. */
class BackgroundModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("TerminalChatBackground")

    Events(ON_WAKE)

    OnCreate {
      ConnectionService.onWake = { sendEvent(ON_WAKE) }
    }

    OnDestroy {
      ConnectionService.onWake = null
    }

    Function("start") {
      ConnectionService.setEnabled(context, true)
      ConnectionService.start(context)
    }

    Function("stop") {
      ConnectionService.setEnabled(context, false)
      context.stopService(Intent(context, ConnectionService::class.java))
    }

    Function("isUnlimited") {
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      power.isIgnoringBatteryOptimizations(context.packageName)
    }

    Function("askUnlimited") {
      val intent = Intent(
        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
        Uri.parse("package:${context.packageName}")
      )
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }
}
