package com.netoptimizer.ultimate

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build
import android.provider.Settings
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.net.InetSocketAddress
import java.net.Socket

@CapacitorPlugin(name = "NetOptimizerNative")
class NetOptimizerPlugin : Plugin() {

    @PluginMethod
    fun getEnvironment(call: PluginCall) {
        val ctx = context
        val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val wm = ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager

        val activeNetwork = cm.activeNetwork
        val caps = activeNetwork?.let { cm.getNetworkCapabilities(it) }
        val linkProps = activeNetwork?.let { cm.getLinkProperties(it) }

        val type = when {
            caps == null -> "unknown"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
            else -> "unknown"
        }

        val dnsArray = JSArray()
        linkProps?.dnsServers?.forEach { dns ->
            dns.hostAddress?.let { dnsArray.put(it) }
        }

        val gateway = linkProps?.routes
            ?.firstOrNull { it.isDefaultRoute && it.gateway != null }
            ?.gateway?.hostAddress

        val adapter = JSObject().apply {
            put("name", linkProps?.interfaceName ?: type)
            put("description", "Adaptador Android ($type)")
            put("type", type)
            put("status", if (activeNetwork != null) "up" else "down")
            put("gateway", gateway)
            put("dnsServers", dnsArray)
        }

        if (type == "wifi") {
            @Suppress("DEPRECATION")
            val info = wm.connectionInfo
            if (info != null) {
                val freq = info.frequency
                val band = when {
                    freq in 2412..2484 -> "2.4GHz"
                    freq in 5170..5895 -> "5GHz"
                    freq in 5925..7125 -> "6GHz"
                    else -> "unknown"
                }
                val rssi = info.rssi
                val signalPct = when {
                    rssi >= -50 -> 100
                    rssi <= -100 -> 0
                    else -> 2 * (rssi + 100)
                }
                val wifiObj = JSObject().apply {
                    put("ssid", info.ssid?.replace("\"", "") ?: "Desconocido (requiere ubicación)")
                    put("rssiDbm", rssi)
                    put("signalPct", signalPct)
                    put("frequencyMhz", freq)
                    put("band", band)
                    put("linkSpeedMbps", info.linkSpeed)
                }
                adapter.put("wifi", wifiObj)
            }
        }

        val limitations = JSArray().apply {
            put("Sin acceso ROOT: Android no permite modificar parámetros TCP del kernel ni el MTU global.")
            put("El cambio de DNS global debe realizarse desde Ajustes → DNS Privado (DoT).")
        }

        val result = JSObject().apply {
            put("platform", "android")
            put("osVersion", "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
            put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
            put("isAdminOrRoot", false)
            put("activeAdapter", adapter)
            put("allAdapters", JSArray().put(adapter))
            put("limitations", limitations)
        }

        call.resolve(result)
    }

    @PluginMethod
    fun pingTcp(call: PluginCall) {
        val host = call.getString("host") ?: "1.1.1.1"
        val port = call.getInt("port") ?: 443
        val timeoutMs = call.getInt("timeoutMs") ?: 2000

        Thread {
            val startNs = System.nanoTime()
            var latencyMs: Double? = null
            try {
                Socket().use { socket ->
                    socket.connect(InetSocketAddress(host, port), timeoutMs)
                    latencyMs = (System.nanoTime() - startNs) / 1_000_000.0
                }
            } catch (_: Exception) {
                latencyMs = null
            }

            val obj = JSObject().apply {
                put("target", host)
                put("timestamp", System.currentTimeMillis())
                put("method", "tcp")
                if (latencyMs != null) {
                    put("latencyMs", Math.round(latencyMs!! * 100.0) / 100.0)
                } else {
                    put("latencyMs", JSObject.NULL)
                }
            }
            call.resolve(obj)
        }.start()
    }

    @PluginMethod
    fun openPrivateDnsSettings(call: PluginCall) {
        try {
            val intent = Intent(Settings.ACTION_WIRELESS_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("opened", true))
        } catch (e: Exception) {
            call.reject("No se pudo abrir Ajustes de red: ${e.message}")
        }
    }
}
