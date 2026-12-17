export const BOOT_LOG = `DMAR: RMRR base: 0x000000aaf45000 end: 0x000000aaf5bfff
CPU1 is up
e820: [mem 0xb0000000-0xf80f7fff] available for PCI devices
smpboot: CPU 3 is now offline
IOThunderboltSwitch::i2cWriteDWord - status = 0xe00002ed
Base memory trampoline at [ffff979680063000] 63000 size 24576
ACPI: MCFG 0x00000000ACDF7000 00003C (v01 SuperCRA TP-N11   00001140 PTEC 00000002)
  DMA zone: 72 pages reserved
Security policy loaded: Safety net for Time Machine (TMSafetyNet)
BRK [0x44a215000, 0x44a215fff] PGTABLE
BRK [0x44a214000, 0x44a214fff] PGTABLE
calling mpo_policy_init for TMSafetyNet
HackNetACPICPU: ProcessorId=4 LocalApicId=3 Enabled
Inode-cache hash table entries: 1048576 (order: 11, 8388608 bytes)
BIOS-e820: [mem 0x00000000aa249000-0x00000000acbfefff] reserved
HackNetACPICPU: ProcessorId=3 LocalApicId=1 Enabled
BTCOEXIST off
smpboot: Allowing 8 CPUs, 4 hotplug CPUs
BIOS-e820: [mem 0x000000000008c000-0x000000000009ffff] reserved
 cache: parent cpu2 should not be sleeping
random: fast init done
ACPI: PCCT 0x00000000ACDDA000 00006E (v05 SuperCRA TP-N11   00001140 PTEC 00000002)
IO80211Controller::dataLinkLayerAttachComplete():  adding HackNetEFINVRAM notification
IOAPIC[0]: apic_id 2, version 32, address 0xfec00000, GSI 0-39
BRK [0x44a213000, 0x44a213fff] PGTABLE
ACPI: SSDT 0x00000000ACDE1000 000152 (v01 SuperCRA Rmv_Batt 00001000 INTL 20120711)
NODE_DATA(0) allocated [mem 0x44dffc000-0x44dffffff]
Last level iTLB entries: 4KB 64, 2MB 8, 4MB 8
ACPI: APIC 0x00000000ACDF8000 000098 (v01 SuperCRA TP-N11 00001140 PTEC 00000002)
SLUB: HWalign=64, Order=0-3, MinObjects=0, CPUs=8, Nodes=1
DMAR: DRHD base: 0x000000fed90000 flags: 0x0
BIOS-e820: [mem 0x0000000000100000-0x00000000aa248fff] usable
... event mask:             000000070000000f
Using GB pages for direct mapping
AirPort: Link Up on en1
ACPI: System State [S0 S3 S4 S5] (S3)
  node   0: [mem 0x0000000100000000-0x000000044dffffff]
reserve setup_data: [mem 0x00000000f80f8000-0x00000000f80f8fff] reserved
RCU restricting CPUs from NR_CPUS=128 to nr_cpu_ids=8.
ACPI: XSDT 0x00000000ACDFE1C0 0000EC (v01 SuperCRA TP-N11   00001140 PTEC 00000002)
ACPI: SSDT 0x00000000ACDDB000 000394 (v02 SuperCRA CppcTabl 00001000 INTL 20120711)
MacAuthEvent en1 Auth result for: 00:60:64:1e:e9:e4 MAC AUTH succeeded
reserve setup_data: [mem 0x0000000000100000-0x00000000a2034017] usable
hpet clockevent registered
e820: update [mem 0xa2034018-0xa2044057] usable ==> usable
IOThunderboltSwitch::i2cWriteDWord - status = 0xe00002ed
x86: Booting SMP configuration:
ACPI: LAPIC_NMI (acpi_id[0x01] high edge lint[0x1])
Last level iTLB entries: 4KB 64, 2MB 8, 4MB 8
  00000-9FFFF write-back`;

type Listener = () => void;
const listeners = new Set<Listener>();
let ready = false;

export function onBootReady(fn: Listener): () => void {
  if (ready) {
    fn();
    return () => {};
  }
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function signalBootReady() {
  if (ready) return;
  ready = true;
  listeners.forEach((l) => l());
  listeners.clear();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("nervy:boot-ready"));
  }
}

export function isBootReady() {
  return ready;
}
