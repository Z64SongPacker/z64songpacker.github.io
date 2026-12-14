import { OOT_DESC } from "./desc/oot.js";
import { AudioTableEntry } from "./romtypes.js";
import { Z64Bank } from "./z64bank.js";
import { Z64Sample } from "./z64sample.js";

class SampleBank{
    samples = [];
    constructor(bytes, offset){
        this.bytes = bytes;
        this.offset = offset;
    }
}

class AudioTable{
    constructor(rom, offset){
        var cursor = offset;
        var numEntries = rom.getInt16(cursor);
        cursor += 0x10; // Skip the header

        console.log("Loading audiotable: " + numEntries);

        this.entries = [];
        for(var i = 0; i < numEntries; i++){
            var entry = new AudioTableEntry(rom, cursor);
            this.entries.push(entry);
            cursor += entry.size();
        }
    }

    // If the size of the entry is 0, that means it's an alias!
    resolveAlias(id){
        var entry = this.entries[id];
        if(entry.entrySize == 0) return entry.offset;
        else return id;
    }
}

export class Z64Rom{
    banks = [];
    sampleBanks = [];

    constructor(rom, game){
        if(rom instanceof Uint8Array) rom = new DataView(rom.buffer, rom.byteOffset, rom.byteLength);
        this.game = game;
        this.desc = OOT_DESC; //  game == "mm" ? MM_DESC : OOT_DESC;
        const d = this.desc;
        const t = this.desc.tables;

        // Get the sample banks
        this.sampleTable = new AudioTable(rom, t.samples.tableOffset);
        for(var entry of this.sampleTable.entries){
            var sampleBytes = new Uint8Array(rom.buffer, t.samples.dataOffset + entry.offset, entry.entrySize);
            this.sampleBanks.push(new SampleBank(sampleBytes, entry.offset));
        }

        // Get the banks
        this.bankTable = new AudioTable(rom, t.banks.tableOffset);
        for(var entry of this.bankTable.entries){
            var bank = new Uint8Array(rom.buffer, t.banks.dataOffset + entry.offset, entry.entrySize);
            this.banks.push(new Z64Bank(this, bank, entry.meta));
        }

        // Set the metadata from the ROM's descriptor
        for(var i = 0; i < this.banks.length; i++){
            var bank = this.banks[i];
            var bankMetadata = d.banks[i];
            bank.displayName = bankMetadata?.name;

            // Set instrument metadata
            for(var f = 0; f < bank.instruments.length; f++){
                if(bankMetadata) bank.instruments[f].displayName = bankMetadata.instruments[f];
            }
        }

        for(var prop in this){
            console.dir(this[prop], { depth: null });
        }
    }

    findInstrumentSample(bank, instrument, zone){
        return bank.z64samples.find(s => s.offset == instrument[`${zone}PitchSample`].sample);
    }
}